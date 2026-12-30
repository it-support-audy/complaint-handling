"use server";

import { onLeaveIds } from "@/server/away";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { mailCaseMembers } from "@/server/mailer";
import { sendChatPing } from "@/server/gchat";
import { validTaxonomyChain } from "@/server/taxonomy-chain";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import {
  CATEGORIES,
  CLASSIFICATIONS,
  PAYMENT_METHODS,
  PRIORITIES,
  ROOT_CAUSE_CATEGORIES,
  SEVERITIES,
  SOLUTION_TYPES,
  SOURCES,
  SCORE_MAX,
  SLA_DAYS,
  SOLUTION_DAYS,
  STAGE_CLOSED,
  addDays,
  handlingScore,
  jakartaDay,
  type Priority,
  type Severity, awayReason } from "@/lib/domain";
import { COMPLAINT_DELETE_ROLE, SCORE_EDITOR_ROLE, can, type Action, type ModuleKey } from "@/lib/rbac";
import type { PatientQuery } from "@/lib/patient-match";
import { docImageIds, docToText, sanitizeDoc } from "@/lib/rich";
import { linkAttachments } from "@/server/attachments";
import { UNIDENTIFIED_NAME, findPatientCases, type MatchReason } from "@/server/patient-cases";
import { searchPatients, type FoundPatient } from "@/server/patient-search";
import { moveFiles, removeFromDrive } from "@/server/drive";
import { guarded } from "@/server/guard";
import { autoJoinUserIds, createComplaintRecord, deleteComplaintRecord } from "@/server/complaint-service";
import { branchesForUser } from "@/server/queries";
import { getCurrentUser, withVisibility, type CurrentUser } from "@/server/session";

const { postBoosts, complaints, complaintMembers, complaintPosts, stageLog, completions, notifications, patients, users, roles, taxonomyUnits, auditLog, surveyResponses, googleReviews } =
  schema;

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const uuid = z.string().uuid();
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** A real calendar day with a 4-digit year, from 2000 up to today (no typo years like 202666). */
const pastDate = dateStr.refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= jakartaDay(), "date");

async function userWith(mod: ModuleKey, action: Action): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && can(user.role.permissions, mod, action) ? user : null;
}

/** The complaint with this code, if the user may see it. */
async function visibleCase(user: CurrentUser, code: string) {
  const [row] = await db
    .select()
    .from(complaints)
    .where(withVisibility(user, "case", eq(complaints.code, String(code ?? "").slice(0, 20))));
  return row ?? null;
}

async function systemPost(complaintId: string, authorId: string, key: string, arg: string | number = "") {
  await db.insert(complaintPosts).values({ complaintId, authorId, kind: "system", body: `${key}:${arg}` });
}

function touch(code: string | null) {
  revalidatePath("/", "layout");
  if (code) revalidatePath(`/complaints/${code}`);
}

/** Files just linked to a case go to Google Drive once the answer is sent; without Drive nothing happens. */
function storeFiles(...ids: string[][]) {
  if (ids.some((x) => x.length)) after(() => moveFiles());
}

/* ---------------- log a complaint ---------------- */

export async function searchPatientsAction(q: string): Promise<FoundPatient[]> {
  const user = await userWith("log", "C");
  if (!user) return [];
  return searchPatients(String(q ?? ""), user.role.scope === "all" ? null : (await branchesForUser(user)).map((b) => b.id));
}

const patientQuery = z.object({ id: uuid.optional(), name: z.string().max(120).optional(), phone: z.string().max(40).optional(), mrNumber: z.string().max(40).optional() });

/**
 * Earlier cases of the patient on the form, to warn about duplicates; null when they could not be read.
 * Only the code, branch, dates and patient name are exposed: what the case says stays with those who may see it.
 */
export async function patientCasesAction(input: PatientQuery): Promise<PatientCase[] | null> {
  const user = await userWith("log", "C");
  const q = patientQuery.safeParse(input);
  if (!user || !q.success) return null;
  const rows = await findPatientCases(q.data);
  if (!rows.length) return [];
  const [allowed, visible] = await Promise.all([
    branchesForUser(user, true),
    can(user.role.permissions, "case", "V")
      ? db.select({ id: complaints.id }).from(complaints).where(withVisibility(user, "case", inArray(complaints.id, rows.map((r) => r.id))))
      : [],
  ]);
  return rows.map((r) => ({
    code: r.code!,
    open: r.status === "open",
    branchName: r.branchName,
    createdAt: r.createdAt,
    closedAt: r.closedAt,
    patientId: r.patientId,
    patientName: r.patientName,
    reason: r.reason,
    canOpen: visible.some((v) => v.id === r.id),
    canMerge: r.status === "open" && allowed.some((b) => b.id === r.branchId),
  }));
}
export type PatientCase = {
  code: string;
  open: boolean;
  branchName: string;
  createdAt: Date;
  closedAt: Date | null;
  patientId: string;
  patientName: string;
  reason: MatchReason;
  canOpen: boolean;
  canMerge: boolean;
};

/** The survey answer or Google review a complaint is raised from ("Raise as complaint"). */
const originSchema = z.object({ kind: z.enum(["survey", "review"]), id: uuid });

const mergeSchema = z.object({
  code: z.string().max(20),
  patientId: uuid,
  source: z.enum(SOURCES),
  summary: z.string().trim().min(3).max(200),
  chronology: z.unknown(),
  attachmentIds: z.array(uuid).max(5).optional().default([]),
  origin: originSchema.nullable().optional(),
});

/** "Add to that case": the new report becomes a post in the patient's open case instead of a second case. */
export async function mergeIntoCaseAction(input: z.input<typeof mergeSchema>): Promise<Result<{ code: string; canOpen: boolean }>> {
  return guarded(() => mergeIntoCase(input));
}

async function mergeIntoCase(input: z.input<typeof mergeSchema>): Promise<Result<{ code: string; canOpen: boolean }>> {
  const user = await userWith("log", "C");
  if (!user) return fail("common.forbidden");
  const parsed = mergeSchema.safeParse(input);
  if (!parsed.success) return fail("log.errMerge");
  const v = parsed.data;
  const [c] = await db
    .select()
    .from(complaints)
    .where(and(eq(complaints.code, v.code), eq(complaints.patientId, v.patientId), eq(complaints.status, "open")));
  const allowed = await branchesForUser(user, true);
  if (!c || !allowed.some((b) => b.id === c.branchId)) return fail("common.forbidden");
  const origin = v.origin ? await raisableOrigin(user, v.origin) : null;
  if (v.origin && !origin) return fail("survey.errRaised");

  const mergedDoc = sanitizeDoc(v.chronology);
  const text = docToText(mergedDoc).trim();
  await db.transaction(async (tx) => {
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `merged:${v.source}` });
    const [post] = await tx
      .insert(complaintPosts)
      .values({
        complaintId: c.id,
        authorId: user.id,
        body: text ? `${v.summary}\n\n${text}` : v.summary,
        doc: mergedDoc && text ? { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: v.summary, marks: [{ type: "bold" }] }] }, ...(mergedDoc.content ?? [])] } : null,
      })
      .returning({ id: complaintPosts.id });
    await linkAttachments(tx, user.id, v.attachmentIds, { complaintId: c.id, postId: post.id });
    await linkAttachments(tx, user.id, docImageIds(mergedDoc), { complaintId: c.id, postId: post.id }, 30);
    await tx
      .insert(complaintMembers)
      .values({ complaintId: c.id, userId: user.id, addedById: user.id })
      .onConflictDoUpdate({ target: [complaintMembers.complaintId, complaintMembers.userId], set: { pending: false } });
    await tx.update(complaints).set({ updatedAt: new Date() }).where(eq(complaints.id, c.id));
    const others = await tx
      .select({ userId: complaintMembers.userId })
      .from(complaintMembers)
      .where(and(eq(complaintMembers.complaintId, c.id), eq(complaintMembers.pending, false), ne(complaintMembers.userId, user.id)));
    if (others.length) {
      await tx.insert(notifications).values(others.map((m) => ({ userId: m.userId, complaintId: c.id, kind: "merged" as const, actorId: user.id })));
    }
  });
  if (origin) await linkOrigin(user, origin, c.id, c.code!);
  storeFiles(v.attachmentIds, docImageIds(mergedDoc));
  touch(c.code);
  return { ok: true, code: c.code!, canOpen: can(user.role.permissions, "case", "V") };
}

export async function autoMembersAction(branchId: string, severity: Severity, priority: Priority) {
  const user = await userWith("log", "C");
  if (!user || !uuid.safeParse(branchId).success || !SEVERITIES.includes(severity) || !PRIORITIES.includes(priority)) return [];
  const ids = await autoJoinUserIds(branchId, { severity, priority });
  if (!ids.length) return [];
  const [rows, leave] = await Promise.all([
    db.select({ id: users.id, name: users.name, team: users.team, leaveUntil: users.leaveUntil, weeklyOff: users.weeklyOff }).from(users).where(inArray(users.id, ids)).orderBy(users.name),
    onLeaveIds(),
  ]);
  return rows.map((r) => ({ id: r.id, name: r.name, away: awayReason({ ...r, onLeave: leave.has(r.id) }) }));
}

const newComplaintSchema = z.object({
  source: z.enum(SOURCES),
  category: z.enum(CATEGORIES),
  severity: z.enum(SEVERITIES),
  priority: z.enum(PRIORITIES),
  summary: z.string().trim().min(3).max(200),
  chronology: z.unknown(),
  branchId: uuid,
  treatmentDate: z.union([pastDate, z.literal("")]),
  patient: z.union([
    z.object({ mode: z.literal("existing"), id: uuid, mrNumber: z.string().trim().max(40).optional() }),
    z.object({
      mode: z.literal("new"),
      name: z.string().trim().min(2).max(120),
      phone: z.string().trim().max(40),
      mrNumber: z.string().trim().max(40),
    }),
    /** Not identified yet (anonymous reviewer / survey respondent): a placeholder name, identified later in the case. */
    z.object({
      mode: z.literal("unidentified"),
      name: z.string().trim().max(120),
      phone: z.string().trim().max(40),
    }),
  ]),
  origin: originSchema.nullable().optional(),
  extraMemberIds: z.array(uuid).max(30),
  attachmentIds: z.array(uuid).max(5).optional().default([]),
  /** What was promised to the patient about calling back, in free text. */
  callback: z.string().trim().max(300).optional().default(""),
});

export async function createComplaintAction(input: z.input<typeof newComplaintSchema>): Promise<Result<{ code: string; canOpen: boolean }>> {
  return guarded(() => createComplaint(input));
}

async function createComplaint(input: z.input<typeof newComplaintSchema>): Promise<Result<{ code: string; canOpen: boolean }>> {
  const user = await userWith("log", "C");
  if (!user) return fail("common.forbidden");
  const parsed = newComplaintSchema.safeParse(input);
  if (!parsed.success) return fail("log.errRequired");
  const v = parsed.data;

  const allowed = await branchesForUser(user, true);
  if (!allowed.some((b) => b.id === v.branchId)) return fail("common.forbidden");
  let mrChange: { id: string; before: string | null; after: string } | null = null;
  if (v.patient.mode === "existing") {
    const [p] = await db.select({ id: patients.id, mrNumber: patients.mrNumber }).from(patients).where(eq(patients.id, v.patient.id));
    if (!p) return fail("log.errRequired");
    // The MR number is typed in by hand (from CIS), also for a patient who registered after their first complaint.
    const mr = v.patient.mrNumber;
    if (mr && mr !== p.mrNumber) mrChange = { id: p.id, before: p.mrNumber, after: mr };
  }
  const extra = v.extraMemberIds.length
    ? await db.select({ id: users.id }).from(users).where(and(inArray(users.id, v.extraMemberIds), eq(users.active, true)))
    : [];
  const extraIds = v.extraMemberIds.filter((id) => extra.some((u) => u.id === id));

  const doc = sanitizeDoc(v.chronology);
  // A survey answer / review can only be raised once; checked before the case is made.
  const origin = v.origin ? await raisableOrigin(user, v.origin) : null;
  if (v.origin && !origin) return fail("survey.errRaised");

  const { id, code, notified } = await createComplaintRecord({
    source: v.source,
    category: v.category,
    severity: v.severity,
    priority: v.priority,
    summary: v.summary,
    chronology: doc,
    chronologyText: docToText(doc),
    branchId: v.branchId,
    treatmentDate: v.treatmentDate || null,
    patient:
      v.patient.mode === "existing"
        ? { id: v.patient.id }
        : v.patient.mode === "unidentified"
          ? { name: v.patient.name || UNIDENTIFIED_NAME, phone: v.patient.phone || null, mrNumber: null, unidentified: true }
          : { name: v.patient.name, phone: v.patient.phone || null, mrNumber: v.patient.mrNumber || null },
    extraMemberIds: extraIds,
    createdById: user.id,
  });
  if (mrChange) {
    await db.update(patients).set({ mrNumber: mrChange.after }).where(eq(patients.id, mrChange.id));
    await db.insert(auditLog).values({ userId: user.id, action: "edit", entity: "patient", entityId: mrChange.id, detail: { patientMr: [mrChange.before, mrChange.after], complaint: code } });
  }
  if (origin) await linkOrigin(user, origin, id, code);
  after(() => mailCaseMembers(id, notified, user.name, "new"));
  await linkAttachments(db, user.id, v.attachmentIds, { complaintId: id });
  // Images pasted into the chronology belong to the case too (not listed as separate files).
  await linkAttachments(db, user.id, docImageIds(doc), { complaintId: id }, 30);
  storeFiles(v.attachmentIds, docImageIds(doc));
  if (v.callback) await db.update(complaints).set({ callbackNote: v.callback }).where(eq(complaints.id, id));
  touch(code);
  return { ok: true, code, canOpen: can(user.role.permissions, "case", "V") };
}

type Origin = { kind: "survey" | "review"; id: string };

/** The survey answer / review exists in the user's branches, was not raised yet, and the user may raise it. */
async function raisableOrigin(user: CurrentUser, o: Origin): Promise<Origin | null> {
  const perms = user.role.permissions;
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  if (!allowed.length) return null;
  if (o.kind === "survey") {
    if (!can(perms, "surveyAnswers", "E")) return null;
    const [r] = await db
      .select({ id: surveyResponses.id })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.id, o.id), inArray(surveyResponses.branchId, allowed), isNull(surveyResponses.complaintId)));
    return r ? o : null;
  }
  if (!can(perms, "reviewsList", "E")) return null;
  const [r] = await db
    .select({ id: googleReviews.id })
    .from(googleReviews)
    .where(and(eq(googleReviews.id, o.id), inArray(googleReviews.branchId, allowed), isNull(googleReviews.complaintId)));
  return r ? o : null;
}

async function linkOrigin(user: CurrentUser, o: Origin, complaintId: string, code: string) {
  if (o.kind === "survey") await db.update(surveyResponses).set({ complaintId }).where(and(eq(surveyResponses.id, o.id), isNull(surveyResponses.complaintId)));
  else await db.update(googleReviews).set({ complaintId }).where(and(eq(googleReviews.id, o.id), isNull(googleReviews.complaintId)));
  await db.insert(auditLog).values({ userId: user.id, action: "raise", entity: o.kind, entityId: o.id, detail: { code } });
  revalidatePath(o.kind === "survey" ? "/surveys" : "/reviews");
}

/* ---------------- conversation ---------------- */

const postSchema = z.object({
  code: z.string(),
  body: z.string().trim().max(5000),
  /** Formatted body from the editor; when given, the plain text is taken from it. */
  doc: z.unknown().optional(),
  replyToId: uuid.nullable().optional(),
  tag: z.enum(["chronology", "solution"]).nullable().optional(),
  /** Progress update sent along with the post: forward only, up to "investigating". */
  progress: z.object({ stage: z.number().int().min(1).max(STAGE_CLOSED - 1), contactedById: uuid }).nullable().optional(),
  attachmentIds: z.array(uuid).max(5).optional().default([]),
});

/** People who actually are in the case (a call out that was not answered yet does not count). */
async function joinedMembers(complaintId: string) {
  return db
    .select({ id: users.id, name: users.name, team: users.team })
    .from(complaintMembers)
    .innerJoin(users, eq(users.id, complaintMembers.userId))
    .where(and(eq(complaintMembers.complaintId, complaintId), eq(complaintMembers.pending, false)));
}

/** Everyone attached to the case, call-outs not yet answered included: all of them may be @mentioned. */
async function mentionableMembers(complaintId: string) {
  return db
    .select({ id: users.id, name: users.name })
    .from(complaintMembers)
    .innerJoin(users, eq(users.id, complaintMembers.userId))
    .where(eq(complaintMembers.complaintId, complaintId));
}

export async function addPostAction(input: z.input<typeof postSchema>): Promise<Result> {
  return guarded(() => addPost(input));
}

async function addPost(input: z.input<typeof postSchema>): Promise<Result> {
  const user = await userWith("caseThread", "V");
  const parsed = postSchema.safeParse(input);
  if (!user) return fail("common.forbidden");
  if (!parsed.success) return fail("common.failed");
  const v = parsed.data;
  const doc = v.doc ? sanitizeDoc(v.doc) : null;
  const imageIds = docImageIds(doc);
  if (doc) v.body = docToText(doc).trim().slice(0, 5000);
  if (!v.body && !imageIds.length && !v.progress && !v.attachmentIds.length) return fail("common.failed");
  const c = await visibleCase(user, v.code);
  if (!c || c.status !== "open") return fail("common.forbidden");

  const members = await joinedMembers(c.id);
  const everyone = await mentionableMembers(c.id);
  const contact = v.progress ? members.find((m) => m.id === v.progress!.contactedById && m.team !== "management") : null;
  if (v.progress) {
    // Only the Patrel team moves a case forward, and it records who contacted the patient.
    if (user.team !== "patrel" || !can(user.role.permissions, "caseMembers", "E")) return fail("case.progLock");
    if (v.progress.stage <= c.stage || !contact) return fail("case.errProgress");
  }
  if (v.replyToId) {
    const [parent] = await db.select({ id: complaintPosts.id }).from(complaintPosts).where(and(eq(complaintPosts.id, v.replyToId), eq(complaintPosts.complaintId, c.id)));
    if (!parent) return fail("common.failed");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    if (v.progress && contact) {
      const stage = v.progress.stage;
      await tx
        .update(complaints)
        .set({ stage })
        .where(eq(complaints.id, c.id));
      await tx.insert(stageLog).values({ complaintId: c.id, stage, byUserId: user.id, contactedById: contact.id, createdAt: now });
      await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `progress:${stage}|${contact.team}|${contact.name}`, createdAt: now });
    }
    if (v.body || imageIds.length || v.attachmentIds.length) {
      const [post] = await tx
        .insert(complaintPosts)
        .values({ complaintId: c.id, authorId: user.id, body: v.body, doc: doc && (imageIds.length || hasFormatting(doc)) ? doc : null, replyToId: v.replyToId ?? null, tag: v.tag ?? null, createdAt: new Date(now.getTime() + 1) })
        .returning({ id: complaintPosts.id });
      await linkAttachments(tx, user.id, v.attachmentIds, { complaintId: c.id, postId: post.id });
      await linkAttachments(tx, user.id, imageIds, { complaintId: c.id, postId: post.id }, 30);
      if (v.tag === "solution") await advanceForSolution(tx, c, user.id, now);
    }
    await tx.update(complaints).set({ updatedAt: now }).where(eq(complaints.id, c.id));
    const mentioned = everyone.filter((m) => m.id !== user.id && v.body.includes(`@${m.name}`));
    if (mentioned.length) {
      await tx.insert(notifications).values(mentioned.map((m) => ({ userId: m.id, complaintId: c.id, kind: "mention" as const, actorId: user.id })));
    }
  });
  storeFiles(v.attachmentIds, imageIds);
  touch(c.code);
  return { ok: true };
}

/** Reactions the conversation offers. */
const REACTIONS = ["👍", "❤️", "🙏", "👏", "😊", "😮", "✅", "⚠️"];

/** A reaction on a post; pressing the same emoji again takes it back. */
export async function toggleBoostAction(postId: string, emoji = "👍"): Promise<Result> {
  return guarded(() => toggleBoost(postId, emoji));
}

async function toggleBoost(postId: string, emoji = "👍"): Promise<Result> {
  const user = await userWith("caseThread", "V");
  if (!user || !uuid.safeParse(postId).success || !REACTIONS.includes(emoji)) return fail("common.forbidden");
  const [post] = await db.select().from(complaintPosts).where(eq(complaintPosts.id, postId));
  if (!post || post.kind !== "post") return fail("common.failed");
  const [c] = await db.select().from(complaints).where(withVisibility(user, "case", eq(complaints.id, post.complaintId)));
  if (!c) return fail("common.forbidden");
  const removed = await db
    .delete(postBoosts)
    .where(and(eq(postBoosts.postId, postId), eq(postBoosts.userId, user.id), eq(postBoosts.emoji, emoji)))
    .returning({ postId: postBoosts.postId });
  if (!removed.length) await db.insert(postBoosts).values({ postId, userId: user.id, emoji }).onConflictDoNothing();
  touch(c.code);
  return { ok: true };
}

export async function setPostTagAction(postId: string, tag: "chronology" | "solution" | null): Promise<Result> {
  return guarded(() => setPostTag(postId, tag));
}

async function setPostTag(postId: string, tag: "chronology" | "solution" | null): Promise<Result> {
  const user = await userWith("caseThread", "E");
  if (!user || !uuid.safeParse(postId).success || ![null, "chronology", "solution"].includes(tag)) return fail("common.forbidden");
  const [post] = await db.select().from(complaintPosts).where(eq(complaintPosts.id, postId));
  if (!post || post.kind !== "post") return fail("common.failed");
  const [c] = await db.select().from(complaints).where(withVisibility(user, "case", eq(complaints.id, post.complaintId)));
  if (!c || c.status !== "open") return fail("common.forbidden");
  await db.transaction(async (tx) => {
    await tx.update(complaintPosts).set({ tag }).where(eq(complaintPosts.id, postId));
    if (tag === "solution") await advanceForSolution(tx, c, user.id, new Date());
  });
  touch(c.code);
  return { ok: true };
}

/** Edits the case's chronology. Every edit is kept in the audit log (who, when, the text before). */
export async function editChronologyAction(code: string, input: unknown): Promise<Result> {
  return guarded(() => editChronology(code, input));
}

async function editChronology(code: string, input: unknown): Promise<Result> {
  const user = await userWith("case", "E");
  if (!user) return fail("common.forbidden");
  const c = await visibleCase(user, code);
  if (!c || (c.status !== "open" && user.team !== "patrel")) return fail("common.forbidden");
  const doc = sanitizeDoc(input);
  const text = docToText(doc).trim();
  const imageIds = docImageIds(doc);
  if (!text && !imageIds.length) return fail("log.errRequired");
  if (JSON.stringify(doc) === JSON.stringify(c.chronology)) return { ok: true };
  await db.transaction(async (tx) => {
    await tx.update(complaints).set({ chronology: doc, chronologyText: text, updatedAt: new Date() }).where(eq(complaints.id, c.id));
    await linkAttachments(tx, user.id, imageIds, { complaintId: c.id }, 30);
    await tx.insert(auditLog).values({ userId: user.id, action: "edit_chronology", entity: "complaint", entityId: c.code, detail: { before: c.chronologyText } });
  });
  storeFiles(imageIds);
  touch(c.code);
  return { ok: true };
}

/** The author edits their own post while the case is open; the post shows "edited" with the time. */
export async function editPostAction(postId: string, input: unknown): Promise<Result> {
  return guarded(() => editPost(postId, input));
}

async function editPost(postId: string, input: unknown): Promise<Result> {
  const user = await userWith("caseThread", "V");
  if (!user || !uuid.safeParse(postId).success) return fail("common.forbidden");
  const [post] = await db.select().from(complaintPosts).where(eq(complaintPosts.id, postId));
  if (!post || post.kind !== "post" || post.authorId !== user.id) return fail("common.forbidden");
  const [c] = await db.select().from(complaints).where(withVisibility(user, "case", eq(complaints.id, post.complaintId)));
  if (!c || c.status !== "open") return fail("common.forbidden");
  const doc = sanitizeDoc(input);
  const body = docToText(doc).trim().slice(0, 5000);
  const imageIds = docImageIds(doc);
  if (!body && !imageIds.length) return fail("common.failed");
  await db.transaction(async (tx) => {
    await tx
      .update(complaintPosts)
      .set({ body, doc: doc && (imageIds.length || hasFormatting(doc)) ? doc : null, editedAt: new Date() })
      .where(eq(complaintPosts.id, post.id));
    await linkAttachments(tx, user.id, imageIds, { complaintId: c.id, postId: post.id }, 30);
    await tx.insert(auditLog).values({ userId: user.id, action: "edit_post", entity: "complaint", entityId: c.code, detail: { postId: post.id, before: post.body } });
  });
  storeFiles(imageIds);
  touch(c.code);
  return { ok: true };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** True when the document uses anything plain text cannot show (formatting, lists, tables…). */
function hasFormatting(doc: { type: string; marks?: unknown[]; attrs?: object; content?: unknown[] }): boolean {
  if (!["doc", "paragraph", "text", "hardBreak"].includes(doc.type)) return true;
  if (doc.marks?.length || (doc.type === "paragraph" && doc.attrs && Object.keys(doc.attrs).length)) return true;
  return (doc.content ?? []).some((c) => hasFormatting(c as typeof doc));
}

/**
 * A post marked as the solution means the solution is being given to the patient, so the
 * progress moves to that stage ("Pemberian solusi") if it is not there yet.
 */
async function advanceForSolution(tx: Tx, c: { id: string; stage: number }, userId: string, now: Date) {
  const stage = STAGE_CLOSED - 1;
  if (c.stage >= stage) return;
  // The person who contacted the patient last stays the contact for this step.
  const [last] = await tx.select({ contactedById: stageLog.contactedById }).from(stageLog).where(eq(stageLog.complaintId, c.id)).orderBy(desc(stageLog.createdAt)).limit(1);
  const contactId = last?.contactedById ?? userId;
  const [contact] = await tx.select({ name: users.name, team: users.team }).from(users).where(eq(users.id, contactId));
  await tx.update(complaints).set({ stage }).where(eq(complaints.id, c.id));
  await tx.insert(stageLog).values({ complaintId: c.id, stage, byUserId: userId, contactedById: contactId, createdAt: now });
  await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: userId, kind: "system", body: `progress:${stage}|${contact?.team ?? ""}|${contact?.name ?? ""}`, createdAt: now });
  c.stage = stage;
}

/* ---------------- members, call out, handover ---------------- */

async function activeUser(id: string) {
  if (!uuid.safeParse(id).success) return null;
  const [u] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.id, id), eq(users.active, true)));
  return u ?? null;
}

/**
 * Call out: asks people to join a case, with a message. They show up as "called out" and
 * become members once they press "Join case".
 */
export async function callOutAction(code: string, userIds: string[], note: string): Promise<Result<{ names: string[] }>> {
  return guarded(() => callOut(code, userIds, note));
}

async function callOut(code: string, userIds: string[], note: string): Promise<Result<{ names: string[] }>> {
  const user = await userWith("caseMembers", "E");
  const ids = z.array(uuid).min(1).max(20).safeParse(userIds);
  if (!user || !ids.success) return fail("common.forbidden");
  const c = await visibleCase(user, code);
  if (!c || c.status !== "open") return fail("common.forbidden");
  const text = String(note ?? "").trim().slice(0, 1000) || null;
  const targets = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(inArray(users.id, ids.data), eq(users.active, true), ne(users.id, user.id)));
  const names: string[] = [];
  const newly: string[] = [];
  await db.transaction(async (tx) => {
    for (const target of targets) {
      const added = await tx
        .insert(complaintMembers)
        .values({ complaintId: c.id, userId: target.id, addedById: user.id, pending: true, calledOut: true, note: text })
        .onConflictDoNothing()
        .returning({ userId: complaintMembers.userId });
      names.push(target.name);
      if (added.length) {
        newly.push(target.id);
        await tx.insert(notifications).values({ userId: target.id, complaintId: c.id, kind: "callout", actorId: user.id, note: text });
        await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `called:${target.name}` });
      } else {
        // Already in the case: a ping is a reminder with a message, nothing else changes.
        await tx.insert(notifications).values({ userId: target.id, complaintId: c.id, kind: "ping", actorId: user.id, note: text });
        await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `pinged:${target.name}` });
      }
    }
  });
  if (newly.length) after(() => mailCaseMembers(c.id, newly, user.name, "added"));
  const pinged = targets.map((x) => x.id).filter((id) => !newly.includes(id));
  const complaint = { code: c.code ?? "", summary: c.summary };
  if (newly.length) after(() => sendChatPing({ actorName: user.name, targetIds: newly, note: text, complaint, invite: true }));
  if (pinged.length) after(() => sendChatPing({ actorName: user.name, targetIds: pinged, note: text, complaint }));
  touch(c.code);
  return { ok: true, names };
}

/** The person who was called out accepts and becomes a member of the case. */
export async function joinCaseAction(code: string): Promise<Result> {
  return guarded(() => joinCase(code));
}

async function joinCase(code: string): Promise<Result> {
  const user = await getCurrentUser();
  if (!user) return fail("common.forbidden");
  const [c] = await db.select().from(complaints).where(eq(complaints.code, String(code ?? "").slice(0, 20)));
  if (!c || c.status !== "open") return fail("common.forbidden");
  const joined = await db
    .update(complaintMembers)
    .set({ pending: false })
    .where(and(eq(complaintMembers.complaintId, c.id), eq(complaintMembers.userId, user.id), eq(complaintMembers.pending, true)))
    .returning({ userId: complaintMembers.userId });
  if (!joined.length) return fail("common.forbidden");
  await systemPost(c.id, user.id, "joined", user.name);
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), eq(notifications.complaintId, c.id), eq(notifications.kind, "callout"), isNull(notifications.readAt)));
  touch(c.code);
  return { ok: true };
}

export async function removeMemberAction(code: string, userId: string): Promise<Result> {
  return guarded(() => removeMember(code, userId));
}

async function removeMember(code: string, userId: string): Promise<Result> {
  const user = await userWith("caseMembers", "E");
  if (!user || !uuid.safeParse(userId).success) return fail("common.forbidden");
  const c = await visibleCase(user, code);
  if (!c || c.status !== "open" || c.ownerId === userId) return fail("common.forbidden");
  const [target] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  const removed = await db
    .delete(complaintMembers)
    .where(and(eq(complaintMembers.complaintId, c.id), eq(complaintMembers.userId, userId)))
    .returning({ userId: complaintMembers.userId, pending: complaintMembers.pending });
  if (removed.length && target) {
    if (removed[0].pending) {
      await db.delete(notifications).where(and(eq(notifications.userId, userId), eq(notifications.complaintId, c.id), eq(notifications.kind, "callout"), isNull(notifications.readAt)));
    } else {
      await systemPost(c.id, user.id, "left", target.name);
    }
  }
  touch(c.code);
  return { ok: true };
}

export async function handoverAction(code: string, userId: string, note: string): Promise<Result> {
  return guarded(() => handover(code, userId, note));
}

async function handover(code: string, userId: string, note: string): Promise<Result> {
  const user = await userWith("caseMembers", "E");
  if (!user) return fail("common.forbidden");
  const c = await visibleCase(user, code);
  const target = await activeUser(userId);
  if (!c || c.status !== "open" || !target) return fail("common.forbidden");
  const text = String(note ?? "").trim().slice(0, 1000);
  await db.update(complaints).set({ ownerId: target.id, updatedAt: new Date() }).where(eq(complaints.id, c.id));
  await db
    .insert(complaintMembers)
    .values({ complaintId: c.id, userId: target.id, addedById: user.id })
    .onConflictDoUpdate({ target: [complaintMembers.complaintId, complaintMembers.userId], set: { pending: false } });
  if (target.id !== user.id) {
    await db.insert(notifications).values({ userId: target.id, complaintId: c.id, kind: "handover", actorId: user.id, note: text || null });
  }
  await systemPost(c.id, user.id, "handover", target.name);
  if (text) await db.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, body: text });
  touch(c.code);
  return { ok: true };
}

/* ---------------- complete & close ---------------- */

const optUuid = z.preprocess((v) => (v === "" || v == null ? null : v), uuid.nullable());

const completeSchema = z.object({
  source: z.enum(SOURCES),
  classification: z.enum(CLASSIFICATIONS),
  priority: z.enum(PRIORITIES),
  treatmentDate: pastDate,
  paymentMethod: z.enum(PAYMENT_METHODS),
  patientType: z.enum(["old", "new"]),
  patientResponse: z.enum(["pos", "neg"]),
  unitId: uuid,
  doctorName: z.string().trim().max(120),
  specialist: z.string().trim().max(40),
  transactionValue: z.number().int().min(0).max(2_000_000_000).nullable(),
  domainId: uuid,
  categoryId: uuid,
  treatmentId: optUuid,
  subTreatmentId: optUuid,
  hasIc: z.boolean(),
  hasIo: z.boolean(),
  chronologyText: z.string().trim().min(1).max(10_000),
  solutionType: z.enum(SOLUTION_TYPES),
  solutionDate: pastDate,
  solutionText: z.string().trim().min(1).max(10_000),
  rootCauseCategory: z.enum(ROOT_CAUSE_CATEGORIES),
  rootCause: z.string().trim().max(5000),
});
export type CompleteInput = z.input<typeof completeSchema>;

const SEVERITY_OF: Partial<Record<(typeof CLASSIFICATIONS)[number], Severity>> = { Mild: "mild", Hard: "hard", "Special Case": "special" };

export async function completeCaseAction(code: string, input: CompleteInput): Promise<Result<{ score: number }>> {
  return guarded(() => completeCase(code, input));
}

async function completeCase(code: string, input: CompleteInput): Promise<Result<{ score: number }>> {
  const user = await userWith("case", "A");
  if (!user) return fail("common.forbidden");
  const parsed = completeSchema.safeParse(input);
  if (!parsed.success) return fail("case.errComplete");
  const v = parsed.data;
  const c = await visibleCase(user, code);
  if (!c || c.status !== "open") return fail("common.forbidden");

  if (!(await validTaxonomyChain(v))) return fail("case.errComplete");
  const [unit] = await db.select().from(taxonomyUnits).where(eq(taxonomyUnits.id, v.unitId));
  if (!unit) return fail("case.errComplete");
  const isDoctor = /dokter gigi/i.test(unit.name);
  if (isDoctor && !v.doctorName) return fail("case.errComplete");

  const now = new Date();
  const scores = handlingScore({
    hasChronology: true,
    hasSolution: true,
    // Solution speed: the solution date (start of that day, Jakarta) within the solution target.
    solutionOnTime: new Date(`${v.solutionDate}T00:00:00+07:00`).getTime() <= addDays(c.createdAt, SOLUTION_DAYS[c.severity]).getTime(),
    resolvedOnTime: now.getTime() <= c.resolveDueAt.getTime(),
    positiveResponse: v.patientResponse === "pos",
  });
  const severity = SEVERITY_OF[v.classification] ?? c.severity;

  await db.transaction(async (tx) => {
    await tx.insert(completions).values({
      complaintId: c.id,
      classification: v.classification,
      paymentMethod: v.paymentMethod,
      patientType: v.patientType,
      patientResponse: v.patientResponse,
      unitId: v.unitId,
      doctorName: isDoctor ? v.doctorName : null,
      specialist: isDoctor && v.specialist ? v.specialist : null,
      transactionValue: v.transactionValue,
      domainId: v.domainId,
      categoryId: v.categoryId,
      treatmentId: v.treatmentId,
      subTreatmentId: v.subTreatmentId,
      hasInformedConsent: v.hasIc,
      hasInformedOption: v.hasIo,
      chronologyText: v.chronologyText,
      solutionType: v.solutionType,
      solutionDate: v.solutionDate,
      solutionText: v.solutionText,
      rootCauseCategory: v.rootCauseCategory,
      rootCause: v.rootCause || null,
      scoreCompleteness: scores.completeness,
      scoreSolution: scores.solution,
      scoreResolved: scores.resolved,
      scoreFeedback: scores.feedback,
      scoreTotal: scores.total,
      completedById: user.id,
      completedAt: now,
    });
    await tx
      .update(complaints)
      .set({
        status: "closed",
        closedAt: now,
        updatedAt: now,
        stage: STAGE_CLOSED,
        source: v.source,
        severity,
        priority: v.priority,
        treatmentDate: v.treatmentDate,
      })
      .where(eq(complaints.id, c.id));
    await tx.insert(stageLog).values({ complaintId: c.id, stage: 5, byUserId: user.id });
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `closed:${scores.total}` });

    // Everyone in the case hears about the closure; Hard also reaches Head of Patrel, Special also Management.
    const memberRows = await tx
      .select({ userId: complaintMembers.userId })
      .from(complaintMembers)
      .where(and(eq(complaintMembers.complaintId, c.id), eq(complaintMembers.pending, false)));
    // A call out nobody answered ends with the case.
    await tx.delete(complaintMembers).where(and(eq(complaintMembers.complaintId, c.id), eq(complaintMembers.pending, true)));
    const notify = new Set(memberRows.map((m) => m.userId));
    const escalate = severity === "special" ? ["head", "mgmt"] : severity === "hard" ? ["head"] : [];
    if (escalate.length) {
      const extra = await tx
        .select({ id: users.id })
        .from(users)
        .innerJoin(roles, eq(roles.id, users.roleId))
        .where(and(eq(users.active, true), inArray(roles.key, escalate)));
      for (const u of extra) notify.add(u.id);
    }
    notify.delete(user.id);
    if (notify.size) {
      await tx.insert(notifications).values([...notify].map((userId) => ({ userId, complaintId: c.id, kind: "closed" as const, actorId: user.id })));
    }
    await tx.insert(auditLog).values({ userId: user.id, action: "close", entity: "complaint", entityId: c.code, detail: { score: scores.total, classification: v.classification } });
  });
  touch(c.code);
  return { ok: true, score: scores.total };
}

const editCompletionSchema = completeSchema.extend({ contactedById: optUuid.optional() });
export type EditCompletionInput = z.input<typeof editCompletionSchema>;

/** Fix the closing report of a closed case with the same fields as the closing form (verification queue, history). */
export async function editCompletionAction(code: string, input: EditCompletionInput): Promise<Result> {
  return guarded(() => editCompletion(code, input));
}

async function editCompletion(code: string, input: EditCompletionInput): Promise<Result> {
  const user = await userWith("perfTax", "E");
  if (!user) return fail("common.forbidden");
  const parsed = editCompletionSchema.safeParse(input);
  if (!parsed.success) return fail("case.errComplete");
  const v = parsed.data;
  const c = await visibleCase(user, code);
  if (!c || c.status !== "closed") return fail("common.forbidden");
  const [k] = await db.select().from(completions).where(eq(completions.complaintId, c.id));
  if (!k) return fail("common.forbidden");

  if (!(await validTaxonomyChain(v))) return fail("case.errComplete");
  const [unit] = await db.select().from(taxonomyUnits).where(eq(taxonomyUnits.id, v.unitId));
  if (!unit) return fail("case.errComplete");
  const isDoctor = /dokter gigi/i.test(unit.name);
  if (isDoctor && !v.doctorName) return fail("case.errComplete");
  if (v.contactedById) {
    const [contact] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, v.contactedById), eq(users.active, true), ne(users.team, "management")));
    if (!contact) return fail("common.failed");
  }

  const severity = SEVERITY_OF[v.classification] ?? c.severity;
  // A score Head of Patrel set by hand stays; otherwise it follows the edited answers.
  const scores = k.scoreEditedAt
    ? null
    : handlingScore({
        hasChronology: true,
        hasSolution: true,
        solutionOnTime: new Date(`${v.solutionDate}T00:00:00+07:00`).getTime() <= addDays(c.createdAt, SOLUTION_DAYS[severity]).getTime(),
        resolvedOnTime: k.scoreResolved > 0,
        positiveResponse: v.patientResponse === "pos",
      });
  const fields = {
    classification: v.classification,
    paymentMethod: v.paymentMethod,
    patientType: v.patientType,
    patientResponse: v.patientResponse,
    unitId: v.unitId,
    doctorName: isDoctor ? v.doctorName : null,
    specialist: isDoctor && v.specialist ? v.specialist : null,
    transactionValue: v.transactionValue,
    domainId: v.domainId,
    categoryId: v.categoryId,
    treatmentId: v.treatmentId,
    subTreatmentId: v.subTreatmentId,
    hasInformedConsent: v.hasIc,
    hasInformedOption: v.hasIo,
    chronologyText: v.chronologyText,
    solutionType: v.solutionType,
    solutionDate: v.solutionDate,
    solutionText: v.solutionText,
    rootCauseCategory: v.rootCauseCategory,
    rootCause: v.rootCause || null,
  };
  await db.transaction(async (tx) => {
    await tx
      .update(completions)
      .set({
        ...fields,
        ...(scores
          ? { scoreSolution: scores.solution, scoreFeedback: scores.feedback, scoreCompleteness: scores.completeness, scoreResolved: scores.resolved, scoreTotal: scores.total }
          : {}),
      })
      .where(eq(completions.complaintId, c.id));
    await tx
      .update(complaints)
      .set({ source: v.source, severity, priority: v.priority, treatmentDate: v.treatmentDate, updatedAt: new Date() })
      .where(eq(complaints.id, c.id));
    if (v.contactedById) await tx.update(stageLog).set({ contactedById: v.contactedById }).where(and(eq(stageLog.complaintId, c.id), eq(stageLog.stage, 1)));
    const before = Object.fromEntries(Object.keys(fields).map((key) => [key, k[key as keyof typeof fields]]));
    await tx.insert(auditLog).values({
      userId: user.id,
      action: "completion.edit",
      entity: "complaint",
      entityId: c.code,
      detail: { before: { ...before, source: c.source, severity: c.severity, priority: c.priority, treatmentDate: c.treatmentDate, total: k.scoreTotal }, after: { ...fields, source: v.source, severity, priority: v.priority, treatmentDate: v.treatmentDate, total: scores?.total ?? k.scoreTotal } },
    });
  });
  touch(c.code);
  revalidatePath("/performance");
  revalidatePath("/history");
  revalidatePath("/insights");
  return { ok: true };
}

/* ---------------- edit case info / identify patient / score ---------------- */

const caseInfoSchema = z.object({
  /** Case title (the one-line complaint summary). */
  summary: z.string().trim().min(3).max(200),
  source: z.enum(SOURCES),
  category: z.enum(CATEGORIES),
  priority: z.enum(PRIORITIES),
  severity: z.enum(SEVERITIES),
  branchId: uuid,
  treatmentDate: z.union([pastDate, z.literal("")]),
  patient: z.object({
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(40),
    mrNumber: z.string().trim().max(40),
    /** Ticked when the patient behind an anonymous review / survey answer is now known. */
    identified: z.boolean(),
  }),
});
export type CaseInfoInput = z.input<typeof caseInfoSchema>;

/**
 * Corrects the case header: title, channel, category, priority, classification (the resolution deadline
 * follows it), branch, treatment date and the patient's name / phone / MR number.
 */
export async function updateCaseInfoAction(code: string, input: CaseInfoInput): Promise<Result> {
  return guarded(() => updateCaseInfo(code, input));
}

async function updateCaseInfo(code: string, input: CaseInfoInput): Promise<Result> {
  const user = await userWith("case", "E");
  if (!user) return fail("common.forbidden");
  const parsed = caseInfoSchema.safeParse(input);
  if (!parsed.success) return fail("log.errRequired");
  const v = parsed.data;
  const c = await visibleCase(user, code);
  if (!c) return fail("common.forbidden");
  if (c.status !== "open" && user.team !== "patrel") return fail("common.forbidden");
  if (v.branchId !== c.branchId && !(await branchesForUser(user, true)).some((b) => b.id === v.branchId)) return fail("common.forbidden");
  const [p] = await db.select().from(patients).where(eq(patients.id, c.patientId));
  if (!p) return fail("common.failed");

  const changed: Record<string, [unknown, unknown]> = {};
  const diff = (key: string, before: unknown, after: unknown) => {
    if ((before ?? "") !== (after ?? "")) changed[key] = [before ?? null, after ?? null];
  };
  diff("summary", c.summary, v.summary);
  diff("source", c.source, v.source);
  diff("category", c.category, v.category);
  diff("priority", c.priority, v.priority);
  diff("severity", c.severity, v.severity);
  diff("branchId", c.branchId, v.branchId);
  diff("treatmentDate", c.treatmentDate, v.treatmentDate || null);
  diff("patientName", p.name, v.patient.name);
  diff("patientPhone", p.phone, v.patient.phone || null);
  diff("patientMr", p.mrNumber, v.patient.mrNumber || null);
  const identify = p.unidentified && v.patient.identified;
  if (identify) changed.identified = [false, true];
  if (!Object.keys(changed).length) return { ok: true };

  // A new branch, severity or priority can bring in people who auto-join (e.g. Head of Patrel for a case raised to Hard).
  const rejoin = c.status === "open" && ("severity" in changed || "priority" in changed || "branchId" in changed);
  const autoIds = rejoin ? await autoJoinUserIds(v.branchId, v) : [];
  let newly: string[] = [];
  const now = new Date();
  await db.transaction(async (tx) => {
    if (autoIds.length) {
      const added = await tx
        .insert(complaintMembers)
        .values(autoIds.map((userId) => ({ complaintId: c.id, userId, auto: true, addedById: user.id, createdAt: now })))
        .onConflictDoNothing()
        .returning({ userId: complaintMembers.userId });
      newly = added.map((a) => a.userId).filter((id) => id !== user.id);
      if (newly.length) await tx.insert(notifications).values(newly.map((userId) => ({ userId, complaintId: c.id, kind: "assigned" as const, actorId: user.id, createdAt: now })));
    }
    await tx
      .update(patients)
      .set({ name: v.patient.name, phone: v.patient.phone || null, mrNumber: v.patient.mrNumber || null, ...(identify ? { unidentified: false } : {}) })
      .where(eq(patients.id, p.id));
    await tx
      .update(complaints)
      .set({
        summary: v.summary,
        source: v.source,
        category: v.category,
        priority: v.priority,
        severity: v.severity,
        branchId: v.branchId,
        treatmentDate: v.treatmentDate || null,
        // A new classification moves the resolution deadline (counted from when the case was logged).
        ...(v.severity !== c.severity ? { resolveDueAt: addDays(c.createdAt, SLA_DAYS[v.severity]) } : {}),
        updatedAt: now,
      })
      .where(eq(complaints.id, c.id));
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `${identify ? "identified" : "edited"}:${user.name}`, createdAt: now });
    await tx.insert(auditLog).values({ userId: user.id, action: identify ? "identify" : "edit", entity: "complaint", entityId: c.code, detail: changed });
  });
  if (newly.length) after(() => mailCaseMembers(c.id, newly, user.name, "added"));
  touch(c.code);
  return { ok: true };
}

const scoreSchema = z.object({
  solution: z.number().int().min(0).max(SCORE_MAX.solution),
  feedback: z.number().int().min(0).max(SCORE_MAX.feedback),
  completeness: z.number().int().min(0).max(SCORE_MAX.completeness),
  resolved: z.number().int().min(0).max(SCORE_MAX.resolved),
  note: z.string().trim().min(3).max(500),
});
export type ScoreInput = z.input<typeof scoreSchema>;

/** Head of Patrel may correct the handling score of a closed case by hand (with a reason). */
export async function editScoreAction(code: string, input: ScoreInput): Promise<Result<{ total: number }>> {
  return guarded(() => editScore(code, input));
}

async function editScore(code: string, input: ScoreInput): Promise<Result<{ total: number }>> {
  const user = await getCurrentUser();
  if (!user || user.role.key !== SCORE_EDITOR_ROLE) return fail("common.forbidden");
  const parsed = scoreSchema.safeParse(input);
  if (!parsed.success) return fail("case.errScore");
  const v = parsed.data;
  const c = await visibleCase(user, code);
  if (!c || c.status !== "closed") return fail("common.forbidden");
  const [k] = await db.select().from(completions).where(eq(completions.complaintId, c.id));
  if (!k) return fail("common.forbidden");
  const total = v.solution + v.feedback + v.completeness + v.resolved;
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(completions)
      .set({
        scoreSolution: v.solution,
        scoreFeedback: v.feedback,
        scoreCompleteness: v.completeness,
        scoreResolved: v.resolved,
        scoreTotal: total,
        scoreEditedById: user.id,
        scoreEditedAt: now,
      })
      .where(eq(completions.complaintId, c.id));
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `score:${k.scoreTotal}|${total}|${v.note}`, createdAt: now });
    await tx.insert(auditLog).values({
      userId: user.id,
      action: "score.edit",
      entity: "complaint",
      entityId: c.code,
      detail: {
        before: { solution: k.scoreSolution, feedback: k.scoreFeedback, completeness: k.scoreCompleteness, resolved: k.scoreResolved, total: k.scoreTotal },
        after: { ...v, total },
      },
    });
  });
  touch(c.code);
  revalidatePath("/performance");
  return { ok: true, total };
}

/* ---------------- delete a complaint ---------------- */

/** IT Admin only: deletes a complaint and everything in it for good. */
export async function deleteComplaintAction(code: string): Promise<Result> {
  return guarded(async () => {
    const user = await getCurrentUser();
    if (!user || user.role.key !== COMPLAINT_DELETE_ROLE) return fail("common.forbidden");
    const c = await visibleCase(user, code);
    if (!c) return fail("case.notFound");
    const driveIds = await deleteComplaintRecord(c.id, user.id);
    if (driveIds.length) after(() => removeFromDrive(driveIds, c.code, user.id));
    touch(c.code);
    return { ok: true };
  });
}

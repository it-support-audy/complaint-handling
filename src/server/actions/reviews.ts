"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { headerKey, parseCsv, parseDateCell } from "@/lib/csv";
import { REVIEW_COLUMNS } from "@/lib/reviews";
import { createComplaintRecord } from "@/server/complaint-service";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { actionUser, type CurrentUser } from "@/server/session";

const { googleReviews } = schema;
const uuid = z.uuid();

function touch() {
  revalidatePath("/reviews");
  revalidatePath("/surveys");
}

async function ownReview(me: CurrentUser, id: string) {
  const allowed = (await branchesForUser(me)).map((b) => b.id);
  if (!allowed.length) return null;
  const [r] = await db
    .select()
    .from(googleReviews)
    .where(and(eq(googleReviews.id, uuid.parse(id)), inArray(googleReviews.branchId, allowed)));
  return r ?? null;
}

async function raise(me: CurrentUser, r: typeof googleReviews.$inferSelect) {
  const { id: complaintId, code } = await createComplaintRecord({
    source: "gr",
    category: "ops",
    severity: r.rating <= 1 ? "hard" : "mild",
    priority: r.rating <= 2 ? "high" : "medium",
    summary: (r.text.split("\n")[0] || `Google Review ${r.rating} bintang`).slice(0, 140),
    chronology: null,
    chronologyText: `Google Review ${r.rating}★ dari ${r.author}:\n${r.text}`,
    branchId: r.branchId,
    treatmentDate: null,
    patient: { name: r.author, phone: null, mrNumber: null },
    extraMemberIds: [],
    createdById: me.id,
  });
  await db.update(googleReviews).set({ complaintId }).where(eq(googleReviews.id, r.id));
  return code;
}

const reviewInput = z.object({
  branchId: uuid,
  author: z.string().trim().min(1).max(120),
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().max(4000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  autoRaise: z.boolean(),
});

export async function addReviewAction(input: z.input<typeof reviewInput>): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("reviews", "C");
    const v = reviewInput.parse(input);
    if (!(await branchesForUser(me)).some((b) => b.id === v.branchId)) return fail("common.forbidden");
    const [r] = await db
      .insert(googleReviews)
      .values({
        branchId: v.branchId,
        author: v.author,
        rating: v.rating,
        text: v.text,
        reviewedAt: new Date(`${v.date}T12:00:00+07:00`),
        appreciation: v.rating === 5 && v.text.length > 0,
      })
      .returning();
    if (v.autoRaise && v.rating <= 3 && v.text) await raise(me, r);
    await audit(me, "create", "review", r.id);
    touch();
    return { ok: true };
  });
}

export async function importReviewsAction(fileName: string, text: string, autoRaise: boolean): Promise<ActionResult<{ imported: number; skipped: number; raised: number; unknown: string[] }>> {
  return guarded(async () => {
    const me = await actionUser("reviews", "C");
    if (text.length > 3_000_000) return fail("survey.errFile");
    const rows = parseCsv(text);
    if (rows.length < 2) return fail("survey.errEmpty");
    const keys = rows[0].map(headerKey);
    const col: Record<string, number> = {};
    for (const c of REVIEW_COLUMNS) {
      const wanted = [c.title, ...c.aliases].map(headerKey);
      col[c.key] = keys.findIndex((k) => wanted.includes(k));
    }
    if (col.branch < 0 || col.rating < 0) return fail("reviews.errCols");
    const all = await branchesForUser(me);
    if (!all.length) return fail("common.forbidden");
    const byKey = new Map<string, string>();
    for (const b of all) {
      byKey.set(b.name.trim().toLowerCase(), b.id);
      byKey.set(b.code.trim().toLowerCase(), b.id);
    }
    const cell = (r: string[], k: string) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
    const unknown = new Set<string>();
    let imported = 0, skipped = 0, raised = 0;
    for (const r of rows.slice(1, 3001)) {
      const branchId = byKey.get(cell(r, "branch").toLowerCase());
      const rating = Math.round(Number(cell(r, "rating").replace(/[^\d.]/g, "")));
      if (!branchId || !(rating >= 1 && rating <= 5)) {
        if (!branchId && cell(r, "branch")) unknown.add(cell(r, "branch"));
        skipped++;
        continue;
      }
      const author = cell(r, "author").slice(0, 120) || "Google user";
      const body = cell(r, "text").slice(0, 4000);
      const at = parseDateCell(cell(r, "date")) ?? new Date();
      const reply = cell(r, "reply").slice(0, 4000);
      const externalId = (cell(r, "id") || `${branchId}|${author}|${at.toISOString().slice(0, 10)}|${rating}|${body.slice(0, 60)}`).slice(0, 300);
      const [row] = await db
        .insert(googleReviews)
        .values({ externalId, branchId, author, rating, text: body, reviewedAt: at, reply: reply || null, repliedAt: reply ? at : null, appreciation: rating === 5 && body.length > 0 })
        .onConflictDoNothing({ target: googleReviews.externalId })
        .returning();
      if (!row) {
        skipped++;
        continue;
      }
      imported++;
      if (autoRaise && rating <= 3 && body) {
        await raise(me, row);
        raised++;
      }
    }
    await audit(me, "import", "review", null, { fileName, imported, skipped, raised });
    touch();
    if (raised) revalidatePath("/", "layout");
    return { ok: true, imported, skipped, raised, unknown: [...unknown].slice(0, 10) };
  });
}

export async function replyReviewAction(id: string, text: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("reviews", "E");
    const body = z.string().trim().min(1).max(4000).parse(text);
    const r = await ownReview(me, id);
    if (!r) return fail("common.forbidden");
    await db.update(googleReviews).set({ reply: body, repliedAt: new Date(), repliedById: me.id }).where(eq(googleReviews.id, r.id));
    touch();
    return { ok: true };
  });
}

/** Acknowledge: records the name mentioned in the review (if any) and whether it is clinic staff or a doctor. */
export async function ackReviewAction(id: string, mention: string, role: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("reviews", "E");
    const v = z.object({ mention: z.string().trim().max(120), role: z.enum(["", "staff", "doctor"]) }).parse({ mention, role });
    if (v.mention && !v.role) return fail("reviews.errRole");
    const r = await ownReview(me, id);
    if (!r) return fail("common.forbidden");
    await db
      .update(googleReviews)
      .set({ ackMention: v.mention || null, ackRole: v.mention ? v.role : null, ackById: me.id, ackAt: new Date() })
      .where(eq(googleReviews.id, r.id));
    touch();
    return { ok: true };
  });
}

export async function appreciateReviewAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("reviews", "E");
    const r = await ownReview(me, id);
    if (!r) return fail("common.forbidden");
    await db.update(googleReviews).set({ appreciation: true }).where(eq(googleReviews.id, r.id));
    touch();
    return { ok: true };
  });
}

export async function unidReviewAction(id: string, unidentified: boolean, status: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("reviews", "E");
    const st = z.enum(["not", "rep", "noowner"]).parse(status);
    const r = await ownReview(me, id);
    if (!r) return fail("common.forbidden");
    await db.update(googleReviews).set({ unidentified, unidStatus: unidentified ? st : "not" }).where(eq(googleReviews.id, r.id));
    touch();
    return { ok: true };
  });
}

export async function raiseReviewAction(id: string): Promise<ActionResult<{ code: string }>> {
  return guarded(async () => {
    const me = await actionUser("reviews", "E");
    await actionUser("log", "C");
    const r = await ownReview(me, id);
    if (!r) return fail("common.forbidden");
    if (r.complaintId) return fail("survey.errRaised");
    if (r.rating > 3) return fail("survey.errNotLow");
    const code = await raise(me, r);
    await audit(me, "raise", "review", r.id, { code });
    touch();
    revalidatePath("/", "layout");
    return { ok: true, code };
  });
}

import { and, asc, desc, eq, gte, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { slaState, type Priority, type SlaState, type Source } from "@/lib/domain";
import type { CompleteInput } from "@/server/actions/complaints";
import { fmtDuration, type T } from "@/i18n/shared";
import type { DataViewModule } from "@/lib/rbac";
import { countsAsComplaint } from "./history";
import { withVisibility, type CurrentUser } from "./session";
import { inWindow, type DateWindow } from "./window";

const { complaints, complaintMembers, complaintPosts, patients, branches, users, areas } = schema;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type ComplaintFilter = {
  /** The menu the list is shown on; decides how much the user sees. */
  mod: DataViewModule;
  status?: "open" | "closed";
  branchId?: string;
  /** Several branches (the branch filter); ignored when branchId is set. */
  branchIds?: string[];
  from?: Date;
  /** Date filter on the day the complaint was recorded. */
  win?: DateWindow;
  /** Only cases the user is a member of. */
  mine?: boolean;
  /** Leave out unobjective complaints, for pages that count. */
  counted?: boolean;
  limit?: number;
  order?: "newest" | "due";
};

export async function fetchComplaints(user: CurrentUser, f: ComplaintFilter) {
  const owner = alias(users, "owner");
  const conds: (SQL | undefined)[] = [
    f.status ? eq(complaints.status, f.status) : undefined,
    f.branchId ? eq(complaints.branchId, f.branchId) : f.branchIds ? inArray(complaints.branchId, f.branchIds.length ? f.branchIds : [NIL_UUID]) : undefined,
    f.from ? gte(complaints.createdAt, f.from) : undefined,
    f.win ? inWindow(complaints.createdAt, f.win) : undefined,
    f.counted ? countsAsComplaint(complaints.id) : undefined,
    f.mine
      ? sql`exists (select 1 from ${complaintMembers} where ${complaintMembers.complaintId} = ${complaints.id} and ${complaintMembers.userId} = ${user.id} and ${complaintMembers.pending} = false)`
      : undefined,
  ];
  const rows = await db
    .select({
      id: complaints.id,
      code: complaints.code,
      summary: complaints.summary,
      source: complaints.source,
      category: complaints.category,
      severity: complaints.severity,
      priority: complaints.priority,
      stage: complaints.stage,
      status: complaints.status,
      createdAt: complaints.createdAt,
      resolveDueAt: complaints.resolveDueAt,
      closedAt: complaints.closedAt,
      branchId: complaints.branchId,
      branchName: branches.name,
      patientName: patients.name,
      ownerId: complaints.ownerId,
      ownerName: owner.name,
      postCount: sql<number>`(select count(*)::int from ${complaintPosts} where ${complaintPosts.complaintId} = ${complaints.id} and ${complaintPosts.kind} = 'post')`,
    })
    .from(complaints)
    .innerJoin(patients, eq(patients.id, complaints.patientId))
    .innerJoin(branches, eq(branches.id, complaints.branchId))
    .leftJoin(owner, eq(owner.id, complaints.ownerId))
    .where(withVisibility(user, f.mod, ...conds))
    .orderBy(f.order === "due" ? asc(complaints.resolveDueAt) : desc(complaints.createdAt))
    .limit(f.limit ?? 500);

  const ids = rows.map((r) => r.id);
  const members = ids.length
    ? await db
        .select({ complaintId: complaintMembers.complaintId, userId: users.id, name: users.name, pending: complaintMembers.pending })
        .from(complaintMembers)
        .innerJoin(users, eq(users.id, complaintMembers.userId))
        .where(inArray(complaintMembers.complaintId, ids))
    : [];
  const byComplaint = new Map<string, typeof members>();
  for (const m of members) {
    const list = byComplaint.get(m.complaintId);
    if (list) list.push(m);
    else byComplaint.set(m.complaintId, [m]);
  }
  return rows.map((r) => {
    const all = byComplaint.get(r.id) ?? [];
    return {
      ...r,
      /** People in the case; someone called out who has not joined yet is not counted. */
      memberNames: all.filter((m) => !m.pending).map((m) => m.name),
      /** Everyone already in or called out, so they are not called out twice. */
      memberIds: all.map((m) => m.userId),
    };
  });
}

export type ComplaintRow = Awaited<ReturnType<typeof fetchComplaints>>[number];

/** The deadline that matters now: the single resolution SLA. */
export function slaInfo(
  r: Pick<ComplaintRow, "status" | "resolveDueAt" | "closedAt">,
  t: T,
  now = new Date(),
): { state: SlaState; text: string } {
  if (r.status === "closed") {
    const state = slaState(r.resolveDueAt, r.closedAt ?? now);
    return { state, text: state === "done" ? t("sla.onTime") : t("sla.late") };
  }
  const due = r.resolveDueAt;
  const state = slaState(due, null, now);
  const dur = fmtDuration(due.getTime() - now.getTime(), t);
  return { state, text: state === "breach" ? t("sla.over", { t: dur }) : t("sla.left", { t: dur }) };
}

/** Branches the user may pick or filter by (their data scope), active first. Scopes "branch" and "own" have only the branches set for the user. */
export async function branchesForUser(user: CurrentUser, onlyActive = false) {
  const conds: (SQL | undefined)[] = [onlyActive ? eq(branches.active, true) : undefined];
  if (user.role.scope === "area") conds.push(user.areaId ? eq(branches.areaId, user.areaId) : sql`false`);
  if (user.role.scope === "branch" || user.role.scope === "own") {
    conds.push(user.branchIds.length ? inArray(branches.id, user.branchIds) : sql`false`);
  }
  return db
    .select({ id: branches.id, code: branches.code, name: branches.name, areaName: areas.name, active: branches.active })
    .from(branches)
    .leftJoin(areas, eq(areas.id, branches.areaId))
    .where(and(...conds))
    .orderBy(asc(branches.name));
}

export async function activeUsers() {
  return db
    .select({ id: users.id, name: users.name, roleName: schema.roles.name, roleKey: schema.roles.key, team: users.team, leaveUntil: users.leaveUntil, weeklyOff: users.weeklyOff })
    .from(users)
    .innerJoin(schema.roles, eq(schema.roles.id, users.roleId))
    .where(eq(users.active, true))
    .orderBy(asc(users.name));
}

/** Doctor names seen in closed cases and survey answers, for the doctor picker. */
export async function doctorNames(): Promise<string[]> {
  const { completions, surveyResponses } = schema;
  const [a, b] = await Promise.all([
    db
      .selectDistinct({ name: completions.doctorName })
      .from(completions)
      .where(and(isNotNull(completions.doctorName), sql`${completions.doctorName} <> ''`))
      .limit(300),
    db
      .selectDistinct({ name: surveyResponses.doctorName })
      .from(surveyResponses)
      .where(and(isNotNull(surveyResponses.doctorName), sql`${surveyResponses.doctorName} <> ''`))
      .limit(300),
  ]);
  return [...new Set([...a, ...b].map((d) => d.name!.trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));
}

/** The closing form filled with a closed case's report, to edit it. */
export function completionInput(k: typeof schema.completions.$inferSelect, c: { source: Source; priority: Priority; treatmentDate: string | null }): CompleteInput {
  type V = CompleteInput;
  return {
    source: c.source,
    classification: k.classification as V["classification"],
    priority: c.priority,
    treatmentDate: c.treatmentDate ?? "",
    // Older reports hold card / cash / transfer / instalment / other: all paid without insurance.
    paymentMethod: k.paymentMethod === "insurance" ? "insurance" : "non_insurance",
    patientType: k.patientType as V["patientType"],
    patientResponse: k.patientResponse as V["patientResponse"],
    unitId: k.unitId ?? "",
    doctorName: k.doctorName ?? "",
    specialist: k.specialist ?? "",
    transactionValue: k.transactionValue,
    domainId: k.domainId ?? "",
    categoryId: k.categoryId ?? "",
    treatmentId: k.treatmentId ?? "",
    subTreatmentId: k.subTreatmentId ?? "",
    hasIc: k.hasInformedConsent,
    hasIo: k.hasInformedOption,
    chronologyText: k.chronologyText,
    solutionType: k.solutionType as V["solutionType"],
    solutionDate: k.solutionDate,
    solutionText: k.solutionText,
    rootCauseCategory: (k.rootCauseCategory ?? "") as V["rootCauseCategory"],
    rootCause: k.rootCause ?? "",
  };
}

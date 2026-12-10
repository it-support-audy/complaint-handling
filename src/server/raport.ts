import { and, avg, count, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthRange } from "@/lib/period";
import { psiOf, psiPoints } from "@/lib/raport";
import { SURVEY_LOW } from "@/lib/survey";

const { branches, surveyResponses, raportInputs, complaints, completions, users, stageLog } = schema;

export async function raportRows(month: string, branchIds: string[]) {
  if (!branchIds.length) return [];
  const [from, to] = monthRange(month);
  const [meta, links, posAuto, inputs, handling, totals] = await Promise.all([
    db.select({ id: branches.id, name: branches.name, target: branches.surveyTarget }).from(branches).where(inArray(branches.id, branchIds)),
    db
      .select({ id: surveyResponses.branchId, n: count() })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.month, month), inArray(surveyResponses.branchId, branchIds)))
      .groupBy(surveyResponses.branchId),
    // Fallback when Patrel has not typed the number: answers whose lowest score is above "needs review".
    db
      .select({ id: surveyResponses.branchId, n: count() })
      .from(surveyResponses)
      .where(
        and(
          eq(surveyResponses.month, month),
          inArray(surveyResponses.branchId, branchIds),
          sql`not exists (select 1 from jsonb_each_text(${surveyResponses.scores}) s where s.value::numeric <= ${SURVEY_LOW})`,
        ),
      )
      .groupBy(surveyResponses.branchId),
    db.select().from(raportInputs).where(and(eq(raportInputs.month, month), inArray(raportInputs.branchId, branchIds))),
    db
      .select({ id: complaints.branchId, v: avg(completions.scoreTotal) })
      .from(completions)
      .innerJoin(complaints, eq(complaints.id, completions.complaintId))
      .where(and(inArray(complaints.branchId, branchIds), gte(completions.completedAt, from), lt(completions.completedAt, to)))
      .groupBy(complaints.branchId),
    db
      .select({ id: complaints.branchId, n: count() })
      .from(complaints)
      .where(and(inArray(complaints.branchId, branchIds), gte(complaints.createdAt, from), lt(complaints.createdAt, to)))
      .groupBy(complaints.branchId),
  ]);
  const get = <T extends { id: string }>(xs: T[], id: string) => xs.find((x) => x.id === id);
  return meta
    .map((b) => {
      const link = get(links, b.id)?.n ?? 0;
      const typed = inputs.find((i) => i.branchId === b.id)?.positive;
      const positive = typed ?? get(posAuto, b.id)?.n ?? 0;
      const h = get(handling, b.id)?.v;
      const handlingPct = h === undefined || h === null ? null : Number(h);
      const s = psiOf({ target: b.target, link, positive, handling: handlingPct ?? 100 });
      return { ...b, link, positive, typed: typed !== undefined, handling: handlingPct, ...s, points: psiPoints(s.psi), complaints: get(totals, b.id)?.n ?? 0 };
    })
    .sort((a, b) => b.psi - a.psi);
}

/** Branches with no target and no survey answers have nothing to report. */
export const hasRaport = (r: RaportRow) => r.target > 0 || r.link > 0;

export type RaportRow = Awaited<ReturnType<typeof raportRows>>[number];

/** Branch supervisors ranked three ways for the month. */
export async function spvBoards(month: string, branchIds: string[]) {
  if (!branchIds.length) return [];
  const [from, to] = monthRange(month);
  const spvs = await db
    .select({ userId: users.id, name: users.name, branchId: branches.id, branch: branches.name })
    .from(branches)
    .innerJoin(users, eq(users.id, branches.spvUserId))
    .where(inArray(branches.id, branchIds));
  if (!spvs.length) return [];
  const ids = [...new Set(spvs.map((s) => s.userId))];
  const [cases, ots, handled] = await Promise.all([
    db
      .select({ branchId: complaints.branchId, closedAt: complaints.closedAt, due: complaints.resolveDueAt })
      .from(complaints)
      .where(and(inArray(complaints.branchId, branchIds), gte(complaints.createdAt, from), lt(complaints.createdAt, to))),
    db
      .select({ id: complaints.createdById, n: count() })
      .from(complaints)
      .where(and(inArray(complaints.createdById, ids), eq(complaints.source, "ots"), gte(complaints.createdAt, from), lt(complaints.createdAt, to)))
      .groupBy(complaints.createdById),
    db
      .select({ id: stageLog.byUserId, n: sql<number>`count(distinct ${stageLog.complaintId})::int` })
      .from(stageLog)
      .where(and(inArray(stageLog.byUserId, ids), eq(stageLog.stage, 2), gte(stageLog.createdAt, from), lt(stageLog.createdAt, to)))
      .groupBy(stageLog.byUserId),
  ]);
  const now = new Date();
  return spvs.map((s) => {
    const mine = cases.filter((c) => c.branchId === s.branchId && (c.closedAt || c.due < now));
    const onTime = mine.filter((c) => c.closedAt && c.closedAt <= c.due).length;
    return {
      ...s,
      responsive: mine.length ? Math.round((onTime / mine.length) * 100) : null,
      ots: ots.find((o) => o.id === s.userId)?.n ?? 0,
      handled: handled.find((h) => h.id === s.userId)?.n ?? 0,
    };
  });
}

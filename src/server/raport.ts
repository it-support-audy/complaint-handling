import { and, avg, count, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthRange } from "@/lib/period";
import { LINK_TARGET, psiOf, psiPoints } from "@/lib/raport";
import { SURVEY_LOW, avgScore, minScore } from "@/lib/survey";

const { branches, surveyResponses, raportInputs, complaints, completions, users, stageLog } = schema;

export async function raportRows(month: string, branchIds: string[]) {
  if (!branchIds.length) return [];
  const [from, to] = monthRange(month);
  const [meta, answers, inputs, handling, totals] = await Promise.all([
    db.select({ id: branches.id, name: branches.name }).from(branches).where(inArray(branches.id, branchIds)),
    db
      .select({ id: surveyResponses.branchId, scores: surveyResponses.scores })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.month, month), inArray(surveyResponses.branchId, branchIds))),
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
      const mine = answers.filter((a) => a.id === b.id);
      const avgs = mine.map((a) => avgScore(a.scores)).filter((v): v is number => v !== null);
      // Link survei: the branch's average survey score of the month.
      const link = avgs.length ? avgs.reduce((x, y) => x + y, 0) / avgs.length : null;
      const input = inputs.find((i) => i.branchId === b.id);
      // Positive respondents come from the import (or typed); without it, answers with no score ≤ 3.
      const autoPos = mine.filter((a) => (minScore(a.scores) ?? 0) > SURVEY_LOW).length;
      const positive = input?.positive ?? autoPos;
      const respondents = input?.total ?? mine.length;
      const h = get(handling, b.id)?.v;
      const handlingPct = h === undefined || h === null ? null : Number(h);
      const s = psiOf({ link, positive, respondents, handling: handlingPct ?? 100 });
      return {
        ...b,
        target: LINK_TARGET,
        link,
        answers: mine.length,
        positive,
        respondents,
        typed: input !== undefined,
        handling: handlingPct,
        ...s,
        points: psiPoints(s.psi),
        complaints: get(totals, b.id)?.n ?? 0,
      };
    })
    .sort((a, b) => b.psi - a.psi);
}

/** Branches with no survey answers and no imported numbers have nothing to report. */
export const hasRaport = (r: RaportRow) => r.answers > 0 || r.typed;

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

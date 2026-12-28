import { and, avg, count, eq, gte, inArray, lt, sql, type AnyColumn } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthRange } from "@/lib/period";
import { LINK_TARGET, psiOf, psiPoints } from "@/lib/raport";
import { avgScore } from "@/lib/survey";
import { countsAsComplaint } from "./history";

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
      .where(and(inArray(complaints.branchId, branchIds), gte(completions.completedAt, from), lt(completions.completedAt, to), countsAsComplaint(complaints.id)))
      .groupBy(complaints.branchId),
    db
      .select({ id: complaints.branchId, n: count() })
      .from(complaints)
      .where(and(inArray(complaints.branchId, branchIds), gte(complaints.createdAt, from), lt(complaints.createdAt, to), countsAsComplaint(complaints.id)))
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
      // Patients who responded: typed or imported; until then the survey answers of the month.
      const typed = input?.total != null;
      const patients = input?.total ?? mine.length;
      const complaintCount = get(totals, b.id)?.n ?? 0;
      const h = get(handling, b.id)?.v;
      const handlingPct = h === undefined || h === null ? null : Number(h);
      const s = psiOf({ link, patients, complaints: complaintCount, handling: handlingPct ?? 100 });
      return {
        ...b,
        target: LINK_TARGET,
        link,
        answers: mine.length,
        patients,
        typed,
        handling: handlingPct,
        ...s,
        points: psiPoints(s.psi),
        complaints: complaintCount,
      };
    })
    .sort((a, b) => b.psi - a.psi);
}

/**
 * Raport of several months: each month is computed as usual, then per branch the months that have
 * a raport are averaged (PSI, its parts, link score, handling) and counts are added up.
 */
export async function raportPeriod(keys: string[], branchIds: string[]): Promise<RaportRow[]> {
  if (keys.length <= 1) return raportRows(keys[0], branchIds);
  // A year at a time, so a long period does not ask the database for everything at once.
  const perMonth: RaportRow[][] = [];
  for (let i = 0; i < keys.length; i += 12) perMonth.push(...(await Promise.all(keys.slice(i, i + 12).map((k) => raportRows(k, branchIds)))));
  const byBranch = new Map<string, RaportRow[]>();
  for (const list of perMonth) for (const r of list) byBranch.set(r.id, [...(byBranch.get(r.id) ?? []), r]);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return [...byBranch.values()]
    .map((all) => {
      const months = all.filter(hasRaport);
      const use = months.length ? months : all;
      const psi = mean(use.map((r) => r.psi)) ?? 0;
      return {
        ...use[0],
        link: mean(use.map((r) => r.link).filter((v): v is number => v !== null)),
        answers: all.reduce((a, r) => a + r.answers, 0),
        positive: use.reduce((a, r) => a + r.positive, 0),
        patients: use.reduce((a, r) => a + r.patients, 0),
        typed: all.some((r) => r.typed),
        handling: mean(use.map((r) => r.handling).filter((v): v is number => v !== null)),
        la: mean(use.map((r) => r.la)) ?? 0,
        pa: mean(use.map((r) => r.pa)) ?? 0,
        linkS: mean(use.map((r) => r.linkS)) ?? 0,
        posS: mean(use.map((r) => r.posS)) ?? 0,
        handS: mean(use.map((r) => r.handS)) ?? 0,
        psi,
        points: psiPoints(psi),
        complaints: all.reduce((a, r) => a + r.complaints, 0),
      };
    })
    .sort((a, b) => b.psi - a.psi);
}

/** Created in one of the months (Jakarta time); used with a from/to range so indexes still help. */
const inMonths = (col: AnyColumn, keys: string[]) => sql`to_char(${col} at time zone 'Asia/Jakarta', 'YYYY-MM') in (${sql.join(
  keys.map((k) => sql`${k}`),
  sql`, `,
)})`;

/** Branches with no survey answers and no patient count have nothing to report. */
export const hasRaport = (r: RaportRow) => r.answers > 0 || r.typed;

export type RaportRow = Awaited<ReturnType<typeof raportRows>>[number];

/** Branch supervisors ranked three ways for the month. */
export async function spvBoards(month: string | string[], branchIds: string[]) {
  if (!branchIds.length) return [];
  const keys = typeof month === "string" ? [month] : month;
  const from = monthRange(keys[0])[0];
  const to = monthRange(keys[keys.length - 1])[1];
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
      .where(and(inArray(complaints.branchId, branchIds), gte(complaints.createdAt, from), lt(complaints.createdAt, to), inMonths(complaints.createdAt, keys), countsAsComplaint(complaints.id))),
    db
      .select({ id: complaints.createdById, n: count() })
      .from(complaints)
      .where(and(inArray(complaints.createdById, ids), eq(complaints.source, "ots"), gte(complaints.createdAt, from), lt(complaints.createdAt, to), inMonths(complaints.createdAt, keys), countsAsComplaint(complaints.id)))
      .groupBy(complaints.createdById),
    db
      .select({ id: stageLog.byUserId, n: sql<number>`count(distinct ${stageLog.complaintId})::int` })
      .from(stageLog)
      .where(and(inArray(stageLog.byUserId, ids), eq(stageLog.stage, 2), gte(stageLog.createdAt, from), lt(stageLog.createdAt, to), inMonths(stageLog.createdAt, keys), countsAsComplaint(stageLog.complaintId)))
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

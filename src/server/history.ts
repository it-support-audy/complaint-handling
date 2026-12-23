import { and, desc, eq, gte, ilike, isNotNull, lt, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { UNOBJECTIVE, specialistOf } from "@/lib/domain";
import { DAY_RE, dayStart, monthKey, shiftMonth } from "@/lib/period";
import { visibleComplaints, type CurrentUser } from "./session";

const { complaints, completions, patients, branches, users, taxonomyUnits, taxonomyNodes } = schema;

export type HistoryFilter = {
  doctor?: string;
  spec?: string;
  domain?: string;
  /** Taxonomy category (level 2). */
  category?: string;
  unit?: string;
  branch?: string;
  period: "3m" | "year" | "custom";
  from: string;
  to: string;
  /** The separate list of unobjective complaints. */
  unobjective?: boolean;
};

/** Reads the filter from query parameters; dates are YYYY-MM-DD in Jakarta time. */
export function readHistoryFilter(get: (k: string) => string | null | undefined): HistoryFilter {
  const period = get("period") === "year" || get("period") === "custom" ? (get("period") as "year" | "custom") : "3m";
  const now = monthKey();
  let from = `${shiftMonth(now, -2)}-01`;
  let to = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
  if (period === "year") from = `${now.slice(0, 4)}-01-01`;
  if (period === "custom") {
    const f = get("from"), t = get("to");
    if (f && DAY_RE.test(f)) from = f;
    if (t && DAY_RE.test(t)) to = t;
    if (from > to) [from, to] = [to, from];
  }
  const s = (k: string) => (get(k) ?? "").trim() || undefined;
  // A chosen doctor decides the specialist.
  const doctor = s("doctor");
  const spec = doctor ? specialistOf(doctor) || undefined : s("spec");
  return { doctor, spec, domain: s("domain"), category: s("category"), unit: s("unit"), branch: s("branch"), period, from, to, unobjective: get("list") === "unobjective" };
}

export function historyQuery(f: HistoryFilter) {
  return new URLSearchParams(
    Object.entries({ doctor: f.doctor, spec: f.spec, domain: f.domain, category: f.category, unit: f.unit, branch: f.branch, period: f.period, ...(f.period === "custom" ? { from: f.from, to: f.to } : {}), list: f.unobjective ? "unobjective" : "" }).filter(
      (e): e is [string, string] => Boolean(e[1]),
    ),
  ).toString();
}

/**
 * Condition for queries that count complaints: one closed as Unobjective is left out. `complaintId`
 * is the column holding the complaint's id in the outer query.
 */
export const countsAsComplaint = (complaintId: AnyColumn) =>
  sql`not exists (select 1 from ${completions} as uo where uo.complaint_id = ${complaintId} and uo.classification = ${UNOBJECTIVE})`;

/** The same rule for rows that are already loaded. */
export const isUnobjective = (r: { classification: string | null }) => r.classification === UNOBJECTIVE;

/** Complaints with their closing report. `verified`: only the ones checked by SPV Patrel, which is what Riwayat komplain holds. */
export async function fetchHistory(user: CurrentUser, f: HistoryFilter, { limit = 2000, verified = false }: { limit?: number; verified?: boolean } = {}) {
  const domain = alias(taxonomyNodes, "domain");
  const cat = alias(taxonomyNodes, "cat");
  const treat = alias(taxonomyNodes, "treat");
  const completer = alias(users, "completer");
  const owner = alias(users, "owner");
  const end = new Date(dayStart(f.to).getTime() + 86_400_000);
  const conds: (SQL | undefined)[] = [
    visibleComplaints(user, "dash"),
    verified ? isNotNull(completions.verifiedAt) : undefined,
    gte(complaints.createdAt, dayStart(f.from)),
    lt(complaints.createdAt, end),
    f.branch ? eq(complaints.branchId, f.branch) : undefined,
    f.doctor ? ilike(completions.doctorName, f.doctor) : undefined,
    f.spec && !f.doctor ? eq(completions.specialist, f.spec) : undefined,
    f.domain ? eq(completions.domainId, f.domain) : undefined,
    f.category ? eq(completions.categoryId, f.category) : undefined,
    f.unit ? eq(completions.unitId, f.unit) : undefined,
  ];
  return db
    .select({
      id: complaints.id,
      code: complaints.code,
      createdAt: complaints.createdAt,
      treatmentDate: complaints.treatmentDate,
      source: complaints.source,
      category: complaints.category,
      severity: complaints.severity,
      status: complaints.status,
      summary: complaints.summary,
      chronologyText: complaints.chronologyText,
      resolveDueAt: complaints.resolveDueAt,
      closedAt: complaints.closedAt,
      classification: completions.classification,
      rootCauseCategory: completions.rootCauseCategory,
      branchId: complaints.branchId,
      branchName: branches.name,
      patientName: patients.name,
      doctorName: completions.doctorName,
      specialist: completions.specialist,
      unitName: taxonomyUnits.name,
      domainLabel: domain.label,
      categoryLabel: cat.label,
      treatmentLabel: treat.label,
      score: completions.scoreTotal,
      transactionValue: completions.transactionValue,
      patientResponse: completions.patientResponse,
      solutionText: completions.solutionText,
      finalChronology: completions.chronologyText,
      rootCause: completions.rootCause,
      completedTeam: completer.team,
      ownerTeam: owner.team,
    })
    .from(complaints)
    .innerJoin(patients, eq(patients.id, complaints.patientId))
    .innerJoin(branches, eq(branches.id, complaints.branchId))
    .leftJoin(completions, eq(completions.complaintId, complaints.id))
    .leftJoin(taxonomyUnits, eq(taxonomyUnits.id, completions.unitId))
    .leftJoin(domain, eq(domain.id, completions.domainId))
    .leftJoin(cat, eq(cat.id, completions.categoryId))
    .leftJoin(treat, eq(treat.id, completions.treatmentId))
    .leftJoin(completer, eq(completer.id, completions.completedById))
    .leftJoin(owner, eq(owner.id, complaints.ownerId))
    .where(and(...conds))
    .orderBy(desc(complaints.createdAt))
    .limit(limit);
}

export type HistoryRow = Awaited<ReturnType<typeof fetchHistory>>[number];

/** done · overdue (an SLA passed while open) · running */
export function historyStatus(r: Pick<HistoryRow, "status" | "resolveDueAt">, now = new Date()) {
  if (r.status === "closed") return "done" as const;
  if (r.resolveDueAt < now) return "overdue" as const;
  return "running" as const;
}

/** Who handled the case: the closer's team, or the owner's team while it is open. */
export const handledBy = (r: Pick<HistoryRow, "completedTeam" | "ownerTeam">) => ((r.completedTeam ?? r.ownerTeam) === "branch" ? "branch" : "patrel");

import { MONTH_RE, monthKey, monthRange } from "./period";

/**
 * Year / months / branches filter shared by the report pages. URL: `y=2026&m=1,2,3&b=<id>,<id>`.
 * No `m` means the current month (or the month in the old `month=YYYY-MM` parameter);
 * `m=all` means every month of the year. No `b` means every branch the user may see.
 */
export type Slicer = { year: number; months: number[]; keys: string[]; branchIds: string[]; allMonths: boolean };

export function parseSlicer(sp: Record<string, string | undefined>, allowedBranchIds: string[], fallbackMonth = monthKey()): Slicer {
  const legacy = sp.month && MONTH_RE.test(sp.month) ? sp.month : null;
  const base = legacy ?? fallbackMonth;
  const thisYear = Number(monthKey().slice(0, 4));
  const yRaw = Number(sp.y);
  const year = Number.isInteger(yRaw) && yRaw >= 2020 && yRaw <= thisYear + 1 ? yRaw : Number(base.slice(0, 4));
  let months: number[];
  if (sp.m === "all") months = Array.from({ length: 12 }, (_, i) => i + 1);
  else {
    const picked = [...new Set((sp.m ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12))].sort((a, b) => a - b);
    months = picked.length ? picked : [year === Number(base.slice(0, 4)) ? Number(base.slice(5, 7)) : 12];
  }
  const keys = months.map((m) => `${year}-${String(m).padStart(2, "0")}`);
  const wanted = (sp.b ?? sp.branch ?? "").split(",").filter(Boolean);
  const branchIds = wanted.filter((id) => allowedBranchIds.includes(id));
  return { year, months, keys, branchIds: branchIds.length ? branchIds : allowedBranchIds, allMonths: months.length === 12 };
}

/** [from, to) spanning all selected months (rows must still be filtered by month when months are not adjacent). */
export function slicerRange(keys: string[]): [Date, Date] {
  return [monthRange(keys[0])[0], monthRange(keys[keys.length - 1])[1]];
}

/** The same number of months right before the selection, for "vs previous period" (only for adjacent months). */
export function previousKeys(keys: string[]): string[] | null {
  const idx = keys.map((k) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5, 7)) - 1);
  if (idx.some((v, i) => i && v !== idx[i - 1] + 1)) return null;
  return idx.map((v) => v - keys.length).map((v) => `${Math.floor(v / 12)}-${String((v % 12) + 1).padStart(2, "0")}`);
}

/** Query string of a slicer (plus extra params), for links that keep the filter. */
export function slicerQuery(s: Pick<Slicer, "year" | "months">, branchIds: string[] | undefined, extra: Record<string, string | number | undefined> = {}) {
  const params: [string, string][] = [
    ["y", String(s.year)],
    ["m", s.months.length === 12 ? "all" : s.months.join(",")],
  ];
  if (branchIds?.length) params.push(["b", branchIds.join(",")]);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "" && v !== 0) params.push([k, String(v)]);
  return new URLSearchParams(params).toString();
}

/**
 * Slicer for pages whose default is "all time" (Dashboard): without `y` (or the old `month`)
 * there is no date filter. Branches work as in parseSlicer.
 */
export function parseOptionalSlicer(sp: Record<string, string | undefined>, allowedBranchIds: string[]) {
  const timed = Boolean(sp.y) || Boolean(sp.month && MONTH_RE.test(sp.month));
  const sl = parseSlicer(sp, allowedBranchIds);
  const pickedBranches = sl.branchIds.length === allowedBranchIds.length ? undefined : sl.branchIds;
  if (!timed) return { sl: null, branchIds: sl.branchIds, pickedBranches, range: null, keys: null };
  return { sl, branchIds: sl.branchIds, pickedBranches, range: slicerRange(sl.keys), keys: new Set(sl.keys) };
}

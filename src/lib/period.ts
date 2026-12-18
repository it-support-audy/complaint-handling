/** Month and date-range helpers. All boundaries are in Jakarta time (UTC+7). */

export const MONTH_RE = /^\d{4}-\d{2}$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM of a date in Jakarta. */
export function monthKey(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
}

export function shiftMonth(key: string, n: number) {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Start of a Jakarta day. */
export const dayStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

/** [from, to) of a month. */
export function monthRange(key: string): [Date, Date] {
  return [dayStart(`${key}-01`), dayStart(`${shiftMonth(key, 1)}-01`)];
}

/** The last n months, newest first. */
export function recentMonths(n: number, from = monthKey()) {
  return Array.from({ length: n }, (_, i) => shiftMonth(from, -i));
}

export function monthLabel(key: string, locale: string, short = false) {
  const [y, m] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "id" ? "id-ID" : "en-GB", { month: short ? "short" : "long", year: short ? undefined : "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** Months from a to b inclusive (YYYY-MM), oldest first. */
export function monthsBetween(a: string, b: string) {
  const out: string[] = [];
  for (let k = a; k <= b && out.length < 60; k = shiftMonth(k, 1)) out.push(k);
  return out;
}

export const pickMonth = (v: string | undefined | null, fallback = monthKey()) => (v && MONTH_RE.test(v) ? v : fallback);

export const INSIGHT_PERIODS = ["month", "3m", "year", "all", "custom"] as const;
export type InsightPeriod = (typeof INSIGHT_PERIODS)[number];
/** Months an Insight view covers: one month, the last 3 months, this year, all time (5 years) or a custom month range. */
export type InsightWindow = { per: InsightPeriod; from: string; to: string; keys: string[] };

export function insightWindow(sp: { per?: string | null; month?: string | null; from?: string | null; to?: string | null }): InsightWindow {
  const now = monthKey();
  const per = INSIGHT_PERIODS.find((p) => p === sp.per) ?? "month";
  let from = now;
  let to = now;
  if (per === "month") from = to = pickMonth(sp.month);
  else if (per === "3m") from = shiftMonth(now, -2);
  else if (per === "year") from = `${now.slice(0, 4)}-01`;
  else if (per === "all") from = shiftMonth(now, -59);
  else {
    const a = pickMonth(sp.from, now);
    const b = pickMonth(sp.to, now);
    [from, to] = a <= b ? [a, b] : [b, a];
    if (to > now) to = now;
    if (from > to) from = to;
  }
  const keys = monthsBetween(from, to);
  return { per, from: keys[0], to: keys[keys.length - 1], keys };
}

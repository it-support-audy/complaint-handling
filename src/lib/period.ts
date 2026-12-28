import { dtf } from "./intl";

/** Month and date-range helpers. All boundaries are in Jakarta time (UTC+7). */

export const MONTH_RE = /^\d{4}-\d{2}$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** YYYY-MM of a date in Jakarta. */
export function monthKey(d = new Date()) {
  return dtf("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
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
  return dtf(locale === "id" ? "id-ID" : "en-GB", { month: short ? "short" : "long", year: short ? undefined : "numeric", timeZone: "UTC" }).format(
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

/* ---------------- Date filter of the report pages: presets, fixed / relative range, excluded days and months ---------------- */

/** Presets of the date filter, in the groups they are shown in. */
export const INSIGHT_PRESETS = [
  ["today", "yesterday", "pweek", "7d", "30d"],
  ["month", "pmonth", "p3m", "p12m", "year", "all"],
] as const;
/** `quarter` (this quarter) is only offered on Patrel's Performance. */
export type InsightPeriod = (typeof INSIGHT_PRESETS)[number][number] | "quarter" | "range" | "rel";
export const REL_UNITS = ["day", "week", "month", "year"] as const;
export type RelUnit = (typeof REL_UNITS)[number];
/** Reports look back at most 5 years. */
const MAX_MONTHS = 60;

export type InsightWindow = {
  per: InsightPeriod;
  /** First and last day (YYYY-MM-DD, inclusive). */
  from: string;
  to: string;
  /** Months the days fall in, oldest first. */
  keys: string[];
  /** Relative range: the last n units, with or without the current one. */
  n: number;
  unit: RelUnit;
  cur: boolean;
  /** Excluded weekdays (0 = Sunday … 6 = Saturday) and months (1–12). */
  exDays: number[];
  exMonths: number[];
};
export type InsightParams = { per?: string | null; month?: string | null; from?: string | null; to?: string | null; n?: string | null; /** Unit of a relative range (`unit` is the taxonomy unit filter). */ u?: string | null; cur?: string | null; xd?: string | null; xm?: string | null; /** Older links only: see olderLink. */ y?: string | null; m?: string | null; period?: string | null };

/** YYYY-MM-DD of a date in Jakarta (UTC+7 all year); plain arithmetic because it runs per row. */
export const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
export function shiftDay(day: string, n: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Last day (YYYY-MM-DD) of a month. */
export const lastDayOf = (month: string) => shiftDay(`${shiftMonth(month, 1)}-01`, -1);
const validDay = (v: string | null | undefined) => Boolean(v && DAY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && shiftDay(v, 0) === v);
const numList = (v: string | null | undefined, min: number, max: number) =>
  [...new Set((v ?? "").split(",").filter(Boolean).map(Number))].filter((x) => Number.isInteger(x) && x >= min && x <= max).sort((a, b) => a - b);

/**
 * Links and bookmarks from before every report page had the date filter: year and months
 * (`y=2026&m=1,2` or `m=all`), one month (`month=2026-01`) and the period of Riwayat komplain.
 */
function olderLink(sp: InsightParams, today: string): InsightParams | null {
  const now = today.slice(0, 7);
  if (sp.per) return sp.per === "day" ? { per: "today" } : null;
  if (sp.period) return sp.period === "year" ? { per: "year" } : sp.period === "custom" ? { per: "range", from: sp.from, to: sp.to } : { per: "3m" };
  const y = Number(sp.y);
  if (sp.y && Number.isInteger(y) && y >= 2020 && y <= Number(now.slice(0, 4))) {
    const picked = sp.m === "all" ? Array.from({ length: 12 }, (_, i) => i + 1) : numList(sp.m, 1, 12);
    if (!picked.length) picked.push(y === Number(now.slice(0, 4)) ? Number(now.slice(5)) : 12);
    const keys = picked.map((m) => `${y}-${String(m).padStart(2, "0")}`).filter((k) => k <= now);
    if (!keys.length || (keys.length === 1 && keys[0] === now)) return { per: "month" };
    if (sp.m === "all" && y === Number(now.slice(0, 4))) return { per: "year" };
    const last = keys[keys.length - 1];
    const skipped = monthsBetween(keys[0], last).filter((k) => !keys.includes(k));
    return { per: "range", from: `${keys[0]}-01`, to: lastDayOf(last), xm: skipped.map((k) => Number(k.slice(5))).join(",") };
  }
  if (sp.month && MONTH_RE.test(sp.month)) return sp.month < now ? { per: "range", from: `${sp.month}-01`, to: lastDayOf(sp.month) } : { per: "month" };
  return null;
}

/** Reads the period from the query; `fallback` is the page's period when the query has none. Older links still work. */
export function insightWindow(query: InsightParams, today = dayKey(new Date()), fallback: InsightParams = {}): InsightWindow {
  const now = today.slice(0, 7);
  const sp = olderLink(query, today) ?? (query.per ? query : { ...fallback, xd: query.xd, xm: query.xm });
  let per: InsightPeriod = [...INSIGHT_PRESETS.flat(), "quarter" as const, "range" as const, "rel" as const].find((p) => p === sp.per) ?? "month";
  let from = `${now}-01`;
  let to = today;
  let n = Math.trunc(Number(sp.n));
  let unit = REL_UNITS.find((x) => x === sp.u) ?? "day";
  let cur = sp.cur !== "0";
  if (sp.per === "3m") [per, n, unit, cur] = ["rel", 3, "month", true];
  if (!(n >= 1 && n <= 999)) n = 7;

  // The last n units: with the current one (up to today) or the n full units before it.
  const last = (count: number, u: RelUnit, current: boolean): [string, string] => {
    const back = current ? count - 1 : count;
    if (u === "day") return [shiftDay(today, -back), current ? today : shiftDay(today, -1)];
    if (u === "week") {
      const monday = shiftDay(today, -((weekday(today) + 6) % 7));
      return [shiftDay(monday, -7 * back), current ? today : shiftDay(monday, -1)];
    }
    if (u === "month") return [`${shiftMonth(now, -back)}-01`, current ? today : lastDayOf(shiftMonth(now, -1))];
    const y = Number(now.slice(0, 4));
    return [`${y - back}-01-01`, current ? today : `${y - 1}-12-31`];
  };

  if (sp.per === "custom" || per === "range") {
    per = "range";
    const a = validDay(sp.from) ? sp.from! : MONTH_RE.test(sp.from ?? "") ? `${sp.from}-01` : from;
    const b = validDay(sp.to) ? sp.to! : MONTH_RE.test(sp.to ?? "") ? lastDayOf(sp.to!) : today;
    [from, to] = a <= b ? [a, b] : [b, a];
  } else if (per === "today") from = today;
  else if (per === "yesterday") from = to = shiftDay(today, -1);
  else if (per === "pweek") [from, to] = last(1, "week", false);
  else if (per === "7d") [from, to] = last(7, "day", true);
  else if (per === "30d") [from, to] = last(30, "day", true);
  else if (per === "pmonth") [from, to] = last(1, "month", false);
  else if (per === "p3m") [from, to] = last(3, "month", false);
  else if (per === "p12m") [from, to] = last(12, "month", false);
  else if (per === "quarter") from = `${shiftMonth(now, -((Number(now.slice(5)) - 1) % 3))}-01`;
  else if (per === "year") from = `${now.slice(0, 4)}-01-01`;
  else if (per === "all") from = `${shiftMonth(now, -(MAX_MONTHS - 1))}-01`;
  else if (per === "rel") [from, to] = last(n, unit, cur);

  if (to > today) to = today;
  const oldest = `${shiftMonth(now, -(MAX_MONTHS - 1))}-01`;
  if (to < oldest) to = oldest;
  if (from < oldest) from = oldest;
  if (from > to) from = to;
  const exDays = numList(sp.xd, 0, 6);
  const exMonths = numList(sp.xm, 1, 12);
  return {
    per,
    from,
    to,
    keys: monthsBetween(from.slice(0, 7), to.slice(0, 7)),
    n,
    unit,
    cur,
    // Leaving everything out would always be empty: ignored.
    exDays: exDays.length < 7 ? exDays : [],
    exMonths: exMonths.length < 12 ? exMonths : [],
  };
}

/** The window as query parameters (page links and exports). */
export function insightParams(w: Pick<InsightWindow, "per" | "from" | "to" | "n" | "unit" | "cur" | "exDays" | "exMonths">): Record<string, string> {
  return {
    per: w.per,
    ...(w.per === "range" ? { from: w.from, to: w.to } : {}),
    ...(w.per === "rel" ? { n: String(w.n), u: w.unit, cur: w.cur ? "1" : "0" } : {}),
    ...(w.exDays.length ? { xd: w.exDays.join(",") } : {}),
    ...(w.exMonths.length ? { xm: w.exMonths.join(",") } : {}),
  };
}

/** The window in whole months, for figures that only exist per month (Raport Clinic). */
export function monthsWindow(w: InsightWindow, today = dayKey(new Date())): InsightWindow {
  const from = `${w.keys[0]}-01`;
  const end = lastDayOf(w.keys[w.keys.length - 1]);
  const to = end > today ? today : end;
  // "Last 7 days" and the like become the months they touch.
  const byMonth = !["today", "yesterday", "pweek", "7d", "30d"].includes(w.per) && !(w.per === "rel" && (w.unit === "day" || w.unit === "week"));
  return { ...w, per: byMonth ? w.per : "range", from, to, exDays: [] };
}

/** The Dashboard's period: every complaint, however old, unless a period is chosen. */
export function dashboardWindow(sp: InsightParams, today = dayKey(new Date())) {
  const win = insightWindow(sp, today, { per: "all" });
  return { win, limit: win.per === "all" && !win.exDays.length && !win.exMonths.length ? undefined : win };
}

/** Raport Clinic is made per whole month; the default is last month. */
export const raportWindow = (sp: InsightParams, today = dayKey(new Date())) => monthsWindow(insightWindow(sp, today, { per: "pmonth" }), today);

/** The months to report on, without the ones left out. */
export function windowMonths(w: InsightWindow) {
  const keys = w.keys.filter((k) => notExcluded(w, k));
  return keys.length ? keys : w.keys.slice(-1);
}

/** For file names: 2026-10 for one whole month, else the first and last day. */
export function windowLabel(w: Pick<InsightWindow, "from" | "to">) {
  if (w.from === w.to) return w.from;
  return w.from.endsWith("-01") && w.to === lastDayOf(w.from.slice(0, 7)) ? w.from.slice(0, 7) : `${w.from}_${w.to}`;
}

/** False for a day (or a whole month) left out with "exclude". */
export const notExcluded = (w: InsightWindow, day: string) => !w.exMonths.includes(Number(day.slice(5, 7))) && (day.length < 10 || !w.exDays.includes(weekday(day)));
export const dayInWindow = (w: InsightWindow, day: string) => day >= w.from && day <= w.to && notExcluded(w, day);

/** Records kept per month (pricing SOP) count when the window touches their month. */
export const monthInWindow = (w: InsightWindow, month: string) => w.keys.includes(month) && notExcluded(w, month);

/**
 * Survey answers count for a month (the month they were imported for). When the window covers that whole
 * month the month decides, as on Survey results; for a part of a month the day of the answer does.
 */
export function surveyInWindow(w: InsightWindow, s: { month: string; at: Date }, today = dayKey(new Date())) {
  const whole = `${s.month}-01` >= w.from && (lastDayOf(s.month) <= w.to || (w.to === today && s.month === today.slice(0, 7)));
  return whole && !w.exDays.length ? monthInWindow(w, s.month) : dayInWindow(w, dayKey(s.at));
}

/** The period just before, for "vs previous": the month before a (running) month, else as many days. */
export function previousWindow(w: InsightWindow): { from: string; to: string } {
  const start = w.from.slice(0, 7);
  if (w.keys.length === 1 && w.from === `${start}-01` && (w.per === "month" || w.to === lastDayOf(start))) {
    const p = shiftMonth(start, -1);
    return { from: `${p}-01`, to: lastDayOf(p) };
  }
  const days = Math.round((Date.parse(w.to) - Date.parse(w.from)) / 86_400_000) + 1;
  return { from: shiftDay(w.from, -days), to: shiftDay(w.from, -1) };
}

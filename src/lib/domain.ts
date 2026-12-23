import { dtf, nf } from "./intl";

/** "audy": sent by Audy AI Medical through POST /api/tickets/intake, never picked by hand. */
export const SOURCES = ["pr", "gr", "ots", "email", "sosmed", "survey", "other", "audy"] as const;
/** Channels offered in "Log a complaint"; e-mail and survey link stay only for older cases. */
export const FORM_SOURCES = ["pr", "gr", "ots", "sosmed", "other"] as const;
export const CATEGORIES = ["clinical", "ops"] as const;
export const SEVERITIES = ["mild", "hard", "special"] as const;
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const SCOPES = ["own", "branch", "area", "all"] as const;
export const TEAMS = ["patrel", "branch", "management"] as const;

export type Source = (typeof SOURCES)[number];
export type Category = (typeof CATEGORIES)[number];
export type Severity = (typeof SEVERITIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Scope = (typeof SCOPES)[number];
export type Team = (typeof TEAMS)[number];

/** Days to resolve per classification (single resolution SLA). */
export const SLA_DAYS: Record<Severity, number> = {
  mild: 7,
  hard: 30,
  special: 365,
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  mild: "Mild",
  hard: "Hard",
  special: "Special Case",
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

/** Stage index 0..3: 3 is "closed" and only reached by completing the case. */
export const STAGE_KEYS = ["received", "acknowledged", "investigating", "closed"] as const;
/** Stage 3 is "closed": it is only reached by completing the case, never picked by hand. */
export const STAGE_CLOSED = 3;
export const ROOT_CAUSE_CATEGORIES = ["people", "process", "system", "communication", "environment", "clinical"] as const;

export const CLASSIFICATIONS = ["Mild", "Hard", "Special Case", "Unobjective", "Unidentified"] as const;
/** Classification of a complaint found to be unfounded: kept in its own history list, never counted. */
export const UNOBJECTIVE = "Unobjective" satisfies (typeof CLASSIFICATIONS)[number];
/** Payment method asked when completing a case. Older cases may still hold card / cash / transfer / instalment / other. */
export const PAYMENT_METHODS = ["insurance", "non_insurance"] as const;
export const LEGACY_PAYMENT_METHODS = ["card", "cash", "transfer", "instalment", "other"] as const;
export const SOLUTION_TYPES = ["retreatment", "apology", "compensation", "other"] as const;

export function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * 86_400_000);
}

/** Days to give the patient a solution (handling score "solution speed"). */
export const SOLUTION_DAYS: Record<Severity, number> = { mild: 1, hard: 3, special: 7 };

export function slaDue(severity: Severity, from: Date) {
  return { resolveDueAt: addDays(from, SLA_DAYS[severity]) };
}

export type SlaState = "breach" | "warn" | "ok" | "done";

/** State of a deadline: done if met, breach if passed, warn inside the last 24h. */
export function slaState(due: Date, doneAt: Date | null | undefined, now = new Date()): SlaState {
  if (doneAt) return doneAt.getTime() <= due.getTime() ? "done" : "breach";
  const left = due.getTime() - now.getTime();
  if (left < 0) return "breach";
  return left <= 86_400_000 ? "warn" : "ok";
}

export type Scores = { solution: number; feedback: number; completeness: number; resolved: number; total: number };

/** Maximum of each part of the handling score. */
export const SCORE_MAX = { solution: 40, feedback: 10, completeness: 30, resolved: 20 } as const;

/**
 * Handling score (100): solution speed 40 · patient feedback 10 · completeness of chronology &
 * resolution 30 · resolved / patient back on time 20. IC / IO are recorded but do not change the score.
 */
export function handlingScore(i: {
  hasChronology: boolean;
  hasSolution: boolean;
  solutionOnTime: boolean;
  resolvedOnTime: boolean;
  positiveResponse: boolean;
}): Scores {
  const completeness = i.hasChronology && i.hasSolution ? 30 : 10;
  const solution = i.solutionOnTime ? 40 : 0;
  const resolved = i.resolvedOnTime ? 20 : 0;
  const feedback = i.positiveResponse ? 10 : 0;
  return { solution, feedback, completeness, resolved, total: solution + feedback + completeness + resolved };
}

export function initials(name: string) {
  const parts = name
    .replace(/^(drg\.|dr\.|ibu|bpk\.?|bapak)\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

const AVATAR_COLORS: [string, string][] = [
  ["#E3F7F1", "#0B6B5D"],
  ["#FFE4DE", "#A63A22"],
  ["#FFF1C9", "#7A5200"],
  ["#DDEFFB", "#1B5E8A"],
  ["#ECE6FB", "#5B3FA0"],
  ["#FFE6DA", "#9A3D17"],
  ["#EEF2F3", "#2E3E45"],
];

export function avatarColors(seed: string): [string, string] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

/** Voucher kinds offered as compensation. */
/** Dental specialities used in history, survey and PSI. */
export const SPECIALISTS = ["GP", "Sp.Ort", "Sp.KG", "Sp.KGA", "Sp.BM", "Sp.Pros", "Sp.Perio", "Sp.PM", "Sp.RKG"] as const;

/** Specialty from the doctor's title ("drg. Bima S., Sp.Ort" → "Sp.Ort"); no "Sp." title means a GP. */
export function specialistOf(doctorName: string): (typeof SPECIALISTS)[number] | "" {
  const name = doctorName.trim();
  if (!name) return "";
  const m = name.match(/\bSp\.?\s*([A-Za-z]+)/i);
  if (!m) return "GP";
  const found = SPECIALISTS.find((s) => s.toLowerCase() === `sp.${m[1].toLowerCase()}`);
  return found ?? "GP";
}

export const VOUCHER_TYPES = ["discount", "control", "scaling"] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

/** Today's date in Jakarta, YYYY-MM-DD. */
export const jakartaDay = (d = new Date()) => dtf("en-CA", { timeZone: "Asia/Jakarta" }).format(d);

/** Day of the week in Jakarta, 0 = Monday … 6 = Sunday. */
export function jakartaWeekday(d = new Date()) {
  const wd = dtf("en-US", { timeZone: "Asia/Jakarta", weekday: "short" }).format(d);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(wd);
}

export const LEAVE_REASONS = ["annual", "sick", "holiday", "other"] as const;

/** Patrel always has Saturday and Sunday off. */
export const PATREL_OFF = [5, 6];

export type AwayInput = { team: string; leaveUntil: string | null; weeklyOff?: number[] | null; onLeave?: boolean };

/**
 * Whether someone is probably not in the office: on leave (a leave entry covering today, or
 * until and including leaveUntil), or on their weekly day off (Patrel: Saturday / Sunday).
 */
export function awayReason(u: AwayInput, now = new Date()): "leave" | "dayoff" | null {
  if (u.onLeave || (u.leaveUntil && u.leaveUntil >= jakartaDay(now))) return "leave";
  const wd = jakartaWeekday(now);
  if ((u.team === "patrel" && PATREL_OFF.includes(wd)) || u.weeklyOff?.includes(wd)) return "dayoff";
  return null;
}

export const rupiah = (n: number) => `Rp ${nf("id-ID").format(n)}`;

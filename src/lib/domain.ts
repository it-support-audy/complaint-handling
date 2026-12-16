export const SOURCES = ["pr", "gr", "ots", "email", "sosmed", "survey"] as const;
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
export const PAYMENT_METHODS = ["card", "cash", "transfer", "insurance", "instalment", "other"] as const;
export const SOLUTION_TYPES = ["retreatment", "apology", "compensation", "other"] as const;

export function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * 86_400_000);
}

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

export type Scores = { completeness: number; resolved: number; feedback: number; total: number };

/** Handling score: completeness 30 · resolved on time 60 · patient feedback 10. */
export function handlingScore(i: {
  hasIc: boolean;
  hasIo: boolean;
  hasChronology: boolean;
  hasSolution: boolean;
  resolvedOnTime: boolean;
  positiveResponse: boolean;
}): Scores {
  const both = i.hasChronology && i.hasSolution;
  const completeness = both && i.hasIc && i.hasIo ? 30 : both ? 20 : 10;
  const resolved = i.resolvedOnTime ? 60 : 0;
  const feedback = i.positiveResponse ? 10 : 0;
  return { completeness, resolved, feedback, total: completeness + resolved + feedback };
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
export const jakartaDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);

/** Day of the week in Jakarta, 0 = Monday … 6 = Sunday. */
export function jakartaWeekday(d = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jakarta", weekday: "short" }).format(d);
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

export const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

import type { Dict } from "./dict/id";
import { dtf } from "@/lib/intl";

export const LOCALES = ["id", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = "lang";

export type T = (key: string, vars?: Record<string, string | number>) => string;

/** t("log.sevNote", { a: 1, b: 7 }) — dotted lookup with {var} substitution. */
export function makeT(dict: Dict): T {
  return (key, vars) => {
    let cur: unknown = dict;
    for (const part of key.split(".")) {
      cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[part] : undefined;
    }
    if (typeof cur !== "string") return key;
    return vars ? cur.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? "")) : cur;
  };
}

/** For array entries such as enums.stage. */
export function list(dict: Dict, key: string): string[] {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[part] : undefined;
  }
  return Array.isArray(cur) ? (cur as string[]) : [];
}

const TZ = "Asia/Jakarta";

export function fmtDate(d: Date | string | null | undefined, locale: Locale, withTime = false) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d.length === 10 ? d + "T00:00:00+07:00" : d) : d;
  return dtf(locale === "id" ? "id-ID" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: TZ,
  }).format(date);
}

/** "2 hari", "5 jam", "12 mnt" — magnitude of a duration. */
export function fmtDuration(ms: number, t: T) {
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86_400_000);
  if (days >= 1) return `${days} ${t("sla.day")}`;
  const hours = Math.floor(abs / 3_600_000);
  if (hours >= 1) return `${hours} ${t("sla.hour")}`;
  return `${Math.max(1, Math.floor(abs / 60_000))} ${t("sla.minute")}`;
}

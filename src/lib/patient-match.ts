/** Pure helpers that decide when two patient records may be the same person (no database, no network). */

/** Forms of address typed in front of a name: "Ibu Sari" and "Sari" are the same name. */
export const NAME_TITLES = "ibu|bu|bapak|bpk|pak|ny|nyonya|tn|tuan|nn|nona|an|sdr|sdri|kak|mbak|mba|mas|mr|mrs|ms";

/** 0812-3456-7890, +62 812 3456 7890 and 62812… give the same key; "" when too short to tell people apart. */
export function phoneKey(s: string | null | undefined): string {
  const digits = (s ?? "").replace(/[^0-9]/g, "").replace(/^0*(62)?0*/, "");
  return digits.length >= 8 ? digits : "";
}

/** 0812-3456-7890 → 0812••••890: enough to check with the patient, not enough to call them. */
export function maskPhone(s: string | null | undefined): string | null {
  const digits = (s ?? "").replace(/[^0-9]/g, "");
  if (!digits) return null;
  return digits.length < 9 ? "••••" : `${digits.slice(0, 4)}••••${digits.slice(-3)}`;
}

/** 00-38-11920 → •••920: enough to compare with CIS, not enough to look the patient up. */
export function maskMr(s: string | null | undefined): string | null {
  const k = (s ?? "").replace(/[^A-Za-z0-9]/g, "");
  if (!k) return null;
  return k.length < 6 ? "•••" : `•••${k.slice(-3)}`;
}

export function mrKey(s: string | null | undefined): string {
  const k = (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return k.length >= 4 && !/^0+$/.test(k) ? k : "";
}

export function nameKey(s: string | null | undefined): string {
  const k = (s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(new RegExp(`^(${NAME_TITLES}) `), "");
  return k.length >= 3 ? k : "";
}

/** What is known about the patient on the form: a chosen record, or the details typed so far. */
export type PatientQuery = { id?: string; name?: string; phone?: string; mrNumber?: string };

/** Enough was entered to look for earlier cases. */
export const canMatch = (q: PatientQuery) => Boolean(q.id || nameKey(q.name) || phoneKey(q.phone) || mrKey(q.mrNumber));

import { headerKey } from "./csv";
import { branchMatcher, nameKey } from "./survey-tabs";

/** The patient satisfaction sheet per branch: Cabang · Total Pasien · Respon · Komplain · … */

/** Names used in that sheet → the branch as it is called in the app. */
export const SHEET_NAMES: Record<string, string> = {
  "Bandung Gatsu": "Bandung",
  "Bekasi Grand Galaxy": "Bekasi",
  "Bintaro Sektor 3": "Bintaro",
  "Bogor Gunung Batu": "Gunung Batu",
  "Bogor Jalan Baru": "Bogor Baru",
  "Bogor Pandu Raya": "Bogor",
  "BSD Boulevard": "BSD",
  "Citra Garden 2": "Citra Garden",
  "Depok Kelapa Dua": "Depok",
  "FX Sudirman Mall": "FX Sudirman",
  "Grand Kota Bintang": "Bekasi Kota Bintang",
  "Ketapang Gajah Mada": "Gajah Mada",
  "Kota Baru Parahyangan": "Bandung KBP",
  "Kota Wisata Cibubur": "Kota Wisata",
  PIK: "Pantai Indah Kapuk",
  "PIK 2": "Pantai Indah Kapuk 2",
  "Solo Baru": "Solo",
  "Surabaya Barat": "Surabaya",
  "Surabaya Timur Merr": "Surabaya Merr",
};

/** Branch id by its name in the app, its name in the sheet, or its code. */
export function sheetBranch(branches: { id: string; name: string; code: string }[]) {
  const now = new Map(branches.map((b) => [nameKey(b.name), b.id]));
  const other: Record<string, string> = {};
  for (const [was, is] of Object.entries(SHEET_NAMES)) {
    const id = now.get(nameKey(is));
    // A branch that really has this name goes first.
    if (id && !now.has(nameKey(was))) other[nameKey(was)] = id;
  }
  const byName = branchMatcher(branches, other);
  const byCode = new Map(branches.map((b) => [b.code.toLowerCase(), b.id]));
  return (name: string) => byName(name) ?? byCode.get(name.trim().toLowerCase()) ?? null;
}

/** A whole number of zero or more, or null. "1.109" is 1109. */
function countOf(v: unknown): number | null {
  if (typeof v === "number") return v >= 0 ? Math.min(100_000, Math.round(v)) : null;
  const s = String(v ?? "").trim();
  return /^\d[\d.,\s]*$/.test(s) ? Math.min(100_000, Number(s.replace(/\D/g, ""))) : null;
}

const RESPONDED = ["respon", "respons", "jumlah respon", "responden", "jumlah responden", "pasien respon", "respondents", "total responden", "total respondents", "jumlah pasien", "patients"];
const COMPLAINTS = ["komplain", "jumlah komplain", "total komplain", "complaints", "total complaints"];

export type SheetRow = { branch: string; responded: number | null; complaints: number | null };

/**
 * Rows of the sheet, or null without the branch and respondents columns. The titles may start a few
 * rows down; "Total Pasien" is every visit and never stands in for the respondents.
 */
export function readRespondents(rows: unknown[][]): SheetRow[] | null {
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const keys = rows[i].map((c) => headerKey(String(c ?? "")));
    const find = (names: string[]) => names.map((n) => keys.indexOf(headerKey(n))).find((n) => n >= 0) ?? -1;
    const branch = find(["cabang", "branch", "klinik"]);
    const responded = find(RESPONDED);
    if (branch < 0 || responded < 0) continue;
    const complaints = find(COMPLAINTS);
    return rows
      .slice(i + 1, i + 501)
      .map((r) => ({
        branch: String(r[branch] ?? "").trim(),
        responded: countOf(r[responded]),
        complaints: complaints < 0 ? null : countOf(r[complaints]),
      }))
      .filter((r) => r.branch && !/^(sub|grand)? ?total\b/i.test(r.branch));
  }
  return null;
}

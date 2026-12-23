/** Pure helpers for Google Business Profile data (no database, no network). */

/** Words that say "this is one of our clinics", not which one. */
const GENERIC = new Set(["audy", "dental", "klinik", "gigi", "dokter", "clinic", "cabang"]);

/** What identifies a clinic in its name: "Klinik Gigi Audy Dental - Bintaro Sektor 9" → "bintaro sektor 9". */
export function placeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !GENERIC.has(w))
    .join(" ");
}

export type MatchLocation = { name: string; title: string; storeCode: string | null };
export type MatchBranch = { id: string; code: string; name: string };

/**
 * Finds the branch of each location. `exact`: the store code is the branch code, or the names are
 * the same apart from generic words; safe to use without asking. `suggested`: the branch name is
 * only part of the title ("Bekasi" in "Bekasi Galaxy"), so an admin has to confirm it.
 * A branch claimed by two locations is never matched exactly.
 */
export function matchLocations(locations: MatchLocation[], branches: MatchBranch[]) {
  const exact = new Map<string, string>();
  const suggested = new Map<string, string>();
  const byCode = new Map(branches.map((b) => [b.code.trim().toLowerCase(), b.id]));
  const keyed = branches.map((b) => ({ id: b.id, key: placeKey(b.name) })).filter((b) => b.key);
  const claims = new Map<string, string[]>();
  for (const l of locations) {
    const key = placeKey(l.title);
    const same = keyed.filter((b) => b.key === key);
    const id = byCode.get((l.storeCode ?? "").trim().toLowerCase()) ?? (same.length === 1 ? same[0].id : undefined);
    if (id) {
      claims.set(id, [...(claims.get(id) ?? []), l.name]);
      continue;
    }
    // The longest branch name inside the title: "Bintaro Sektor 9" wins over "Bintaro".
    const inside = keyed.filter((b) => ` ${key} `.includes(` ${b.key} `)).sort((a, b) => b.key.length - a.key.length);
    if (inside.length && inside[0].key.length !== inside[1]?.key.length) suggested.set(l.name, inside[0].id);
  }
  for (const [id, names] of claims) {
    if (names.length === 1) exact.set(names[0], id);
    else names.forEach((n) => suggested.set(n, id));
  }
  return { exact, suggested };
}

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export const starNumber = (v: string | undefined) => STARS[v ?? ""] ?? 0;

/**
 * Google adds a machine translation to some texts, in either order. Returns what the person wrote:
 *   "(Translated by Google) Good\n\n(Original)\nBagus"  → "Bagus"
 *   "Bagus\n\n(Translated by Google)\nGood"             → "Bagus"
 */
export function originalText(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  const original = s.indexOf("(Original)");
  if (s.startsWith("(Translated by Google)") && original >= 0) return s.slice(original + "(Original)".length).trim();
  const translated = s.indexOf("(Translated by Google)");
  return translated > 0 ? s.slice(0, translated).trim() : s;
}

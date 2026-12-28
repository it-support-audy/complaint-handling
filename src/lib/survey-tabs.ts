import { dayOrder, headerKey, parseDateCell, type DayOrder } from "./csv";
import { ASPECT_NAMES, SURVEY_UNITS, matchColumns, type SurveyTag, type SurveyUnit } from "./survey";

/**
 * Reads the survey workbook of the Google Forms, with the questions as column titles: one tab per
 * branch and month, "Kuningan (Desember 2026)", or one per branch for a whole year, "Kuningan".
 * The title tells the branch. The month of an answer is that of its timestamp, never of the tab.
 */

/* ---------------- Tab titles ---------------- */

const MONTHS = [
  ["januari", "january"],
  ["februari", "february"],
  ["maret", "march"],
  ["april"],
  ["mei", "may"],
  ["juni", "june"],
  ["juli", "july"],
  ["agustus", "august"],
  ["september"],
  ["oktober", "october"],
  ["november", "nopember"],
  ["desember", "december"],
];
const monthNo = (word: string) => {
  const w = word.toLowerCase();
  return w.length < 3 ? 0 : MONTHS.findIndex((names) => names.some((n) => n.startsWith(w))) + 1;
};
const yearOf = (digits: string | undefined) => (!digits ? null : digits.length === 4 ? Number(digits) : digits.length === 2 && Number(digits) >= 24 ? 2000 + Number(digits) : null);

const SEP = "[\\s([_–-]+";
const WHOLE_YEAR = new RegExp(`^(.*?)${SEP}(20\\d\\d)\\s*[)\\]]?$`);
const SPAN = new RegExp(`^(.*?)${SEP}(\\p{L}{3,9})\\.?\\s*(?:-|–|s/d|sd|sampai)\\s*(\\p{L}{3,9})\\.?\\s*(20\\d\\d)?\\s*[)\\]]?$`, "u");

/** "Kuningan (Desember 2026)" → branch name, month and year; what the title does not say is null. */
export function tabTitle(title: string): { name: string; month: number | null; year: number | null } {
  // "Kuningan (Jan - Des 2026)" and "Kuningan 2026": more than one month.
  const span = title.trim().match(SPAN);
  if (span && monthNo(span[2]) && monthNo(span[3])) return { name: span[1].trim(), month: null, year: yearOf(span[4]) };
  const whole = title.trim().match(WHOLE_YEAR);
  if (whole && !monthNo(whole[1].match(/\p{L}{3,9}$/u)?.[0] ?? "")) return { name: whole[1].trim(), month: null, year: Number(whole[2]) };
  const m = title.trim().match(/^(.*?)[\s([_–-]+(\p{L}{3,9})\.?\s*['’]?(\d{1,4})?\s*[)\]]?$/u);
  const month = m ? monthNo(m[2]) : 0;
  return m && month ? { name: m[1].trim(), month, year: yearOf(m[3]) } : { name: title.trim(), month: null, year: null };
}

/**
 * YYYY-MM of a tab: from its own title, else from the title of the spreadsheet, else null. It only says
 * which tabs can still get answers; a tab of more than one month is null.
 */
export function tabMonth(title: string, bookTitle: string): string | null {
  const t = tabTitle(title);
  const named = [...new Set((bookTitle.match(/\p{L}{3,9}/gu) ?? []).map(monthNo).filter(Boolean))];
  const month = t.month ?? (named.length === 1 ? named[0] : null);
  const year = t.year ?? (Number(bookTitle.match(/20\d\d/)?.[0]) || null);
  return month && year ? `${year}-${String(month).padStart(2, "0")}` : null;
}

/** Tabs that are never answers: recaps and lists. */
export const isRecapTab = (title: string) => /^(summary|rekap|ringkasan|data cabang|compile|template)/i.test(title.trim());

const plain = (s: string) => s.toLowerCase().replace(/audy dental|klinik|cabang/g, " ");
export const nameKey = (s: string) => headerKey(plain(s));
const wordKey = (s: string) => (plain(s).match(/[a-z0-9]+/g) ?? []).sort().join(" ");

/** Names used in older tabs → the branch as it is called now (checked against the Summary tabs of 2026). */
const OLD_NAMES: Record<string, string> = {
  "Ateri Pondok Indah": "Arteri Pondok Indah",
  "Pondok Indah": "Arteri Pondok Indah",
  "Bandung Gatsu": "Bandung",
  Cikupa: "Citra Raya Cikupa",
  "Depok GDC": "Depok Lama GDC",
  "FX Mall": "FX Sudirman",
  KGB: "Kelapa Gading Boulevard",
  "Kebon Sirih": "The Grove Kebon Sirih",
  "Kelapa Gading": "MOI Kelapa Gading",
  "Mekar Wangi": "Bandung Mekarwangi",
  PIK: "Pantai Indah Kapuk",
  "PIK 2": "Pantai Indah Kapuk 2",
  "Puri Indah": "Puri Pesanggrahan",
  Sawangan: "Shila Sawangan",
  "Surabaya Timur": "Surabaya Merr",
  "Taman Mini": "Pondok Gede (Taman Mini)",
};

/**
 * Finds the branch of a tab by name: as set by hand first, then the exact name, the same words in
 * another order, then an older name. Never by branch code: KRW is Karawang in the sheets and
 * Karawaci in the app.
 */
export function branchMatcher(branches: { id: string; name: string }[], byHand: Record<string, string>) {
  const names = new Map(branches.map((b) => [nameKey(b.name), b.id]));
  const words = new Map(branches.map((b) => [wordKey(b.name), b.id]));
  const old = new Map(Object.entries(OLD_NAMES).map(([was, now]) => [nameKey(was), names.get(nameKey(now))]));
  return (name: string): string | null => byHand[nameKey(name)] ?? names.get(nameKey(name)) ?? words.get(wordKey(name)) ?? old.get(nameKey(name)) ?? null;
}

/* ---------------- Columns ---------------- */

type Col = SurveyUnit | "timestamp" | "doctor" | "comment" | "awareness" | "contact" | "phone";
/** How each question starts. Cipete's form has its own questions, in another order. */
const QUESTIONS: [Col, RegExp][] = [
  ["timestamp", /^(timestamp|cap waktu|stempel waktu)/],
  ["doctor", /^dokter gigi yang menangani/],
  ["rcp", /^resepsionis/],
  ["dentist", /^(dokter gigi (sangat|ramah)|penjelasan dokter)/],
  ["nurse", /^perawat/],
  ["appointment", /^proses pembuatan appointment/],
  ["payment", /^proses pembayaran/],
  ["result", /^(anda senang|proses perawatan minim)/],
  ["experience", /^proses perawatan/],
  ["clinic", /^klinik bersih/],
  ["promoter", /^anda akan merekomendasikan/],
  ["comment", /^saran (dan|&) kritik/],
  ["awareness", /^dari ?mana anda/],
  ["contact", /^nama pasien/],
  ["patrel", /^seberapa puas anda dengan layanan patient/],
];

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Column index per question, or null when this is not a tab with survey answers. */
export function formColumns(header: unknown[]): Partial<Record<Col, number>> | null {
  const titles = header.map((h) => text(h).toLowerCase().replace(/\s+/g, " "));
  const out: Partial<Record<Col, number>> = {};
  titles.forEach((title, i) => {
    const hit = QUESTIONS.find(([, re]) => re.test(title));
    if (hit && out[hit[0]] === undefined) out[hit[0]] = i;
  });
  // Short titles, as in the import template.
  const short = matchColumns(header.map(text));
  const used = new Set(Object.values(out));
  for (const [k, i] of Object.entries(short)) {
    const col = (k === "name" ? "contact" : k) as Col;
    if (i >= 0 && !used.has(i) && out[col] === undefined && !["branch", "specialist", "recommend"].includes(k)) {
      out[col] = i;
      used.add(i);
    }
  }
  // The time is always first; some tabs lost its title ("Kolom 1", "Column 1").
  if (out.timestamp === undefined && !used.has(0)) out.timestamp = 0;
  return out.timestamp !== undefined && SURVEY_UNITS.filter((u) => out[u] !== undefined).length >= 4 ? out : null;
}

/* ---------------- Cells ---------------- */

/** Google Sheets counts days since 30 December 1899, in the clock time shown in the sheet (WIB). */
export function cellDate(v: unknown, order?: DayOrder): Date | null {
  if (typeof v === "number") return v > 40_000 && v < 80_000 ? new Date(Math.round((v - 25_569) * 86_400_000) - 7 * 3_600_000) : null;
  return typeof v === "string" && v.trim() ? parseDateCell(v, order) : null;
}

/** "Budi Santoso 0812-3456-7890" (one free text field) → name and phone number. */
export function splitContact(raw: unknown): { name: string | null; phone: string | null } {
  const s = text(raw).replace(/\s+/g, " ");
  const m = s.match(/(?:\+?62|0)?[\s.-]*8\d(?:[\s.-]*\d){7,11}(?!\d)/) ?? s.match(/\+?\d(?:[\s.-]?\d){6,14}/);
  let phone = m ? m[0].replace(/\D/g, "") : null;
  if (phone?.startsWith("62")) phone = `0${phone.slice(2)}`;
  else if (phone?.startsWith("8")) phone = `0${phone}`;
  const name = (m ? s.replace(m[0], " ") : s)
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:/|()_.+-]+|[\s,;:/|(_+-]+$/g, "")
    .replace(/\(\s*\)?$/, "")
    .trim();
  return { name: /\p{L}/u.test(name) ? name.slice(0, 120) : null, phone: phone?.slice(0, 40) ?? null };
}

const LABELS: Record<string, SurveyTag> = {
  apresiasircp: "aprRcp",
  apresiasiperawat: "aprNurse",
  apresiasiklinik: "aprClinic",
  apresiasidokter: "aprDoctor",
  apresiasimanajemen: "aprMgmt",
  masukanrcp: "mskRcp",
  masukanperawat: "mskNurse",
  masukanklinik: "mskClinic",
  masukanfasilitas: "mskFacility",
  masukanklinikfasilitas: "mskClinic",
  masukandokter: "mskDoctor",
  masukanmanajemen: "mskMgmt",
  neutral: "neutral",
  netral: "neutral",
  unidentified: "unidentified",
};
const FACILITY = ["Fasilitas", "Parkir Sempit / Susah"];
const aspectOf = new Map(ASPECT_NAMES.map((a) => [headerKey(a), a]));

export type TabRow = {
  submittedAt: Date;
  scores: Record<string, number>;
  doctorName: string | null;
  comment: string | null;
  awareness: string | null;
  respondentName: string | null;
  respondentPhone: string | null;
  tag: SurveyTag | null;
  aspect: string | null;
};

/** The answers of one tab. `skipped`: rows with something in them but no time or no score. Null: not a survey tab. */
export function readTab(values: unknown[][]): { rows: TabRow[]; skipped: number } | null {
  const col = formColumns(values[0] ?? []);
  if (!col) return null;
  const known = new Set(Object.values(col));
  const cell = (r: unknown[], k: Col) => (col[k] === undefined ? null : r[col[k]]);
  const cut = (v: unknown, n: number) => text(v).slice(0, n) || null;
  const rows: TabRow[] = [];
  let skipped = 0;
  const order = dayOrder(values.slice(1).map((r) => cell(r, "timestamp")).filter((v) => typeof v === "string"));
  for (const r of values.slice(1)) {
    const scores: Record<string, number> = {};
    for (const u of SURVEY_UNITS) {
      const v = cell(r, u);
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(",", ".")) : NaN;
      if (n >= 1 && n <= 5) scores[u] = Math.round(n * 100) / 100;
    }
    const submittedAt = cellDate(cell(r, "timestamp"), order);
    const any = Object.keys(scores).length > 0;
    if (!submittedAt || !any) {
      if (any || submittedAt) skipped++;
      continue;
    }
    // The label columns have no fixed place or title ("Jenis Respon", "Column 1"), so they are found by what is in them.
    let label = "";
    let aspect: string | null = null;
    r.forEach((v, i) => {
      if (known.has(i) || typeof v !== "string") return;
      const k = headerKey(v);
      if (!label && LABELS[k]) label = k;
      else if (!aspect && aspectOf.has(k)) aspect = aspectOf.get(k)!;
    });
    const tag = label === "masukanklinikfasilitas" && aspect && FACILITY.includes(aspect) ? "mskFacility" : (LABELS[label] ?? null);
    const contact = splitContact(cell(r, "contact"));
    rows.push({
      submittedAt,
      scores,
      doctorName: cut(cell(r, "doctor"), 120),
      comment: cut(cell(r, "comment"), 4000),
      awareness: cut(cell(r, "awareness"), 120),
      respondentName: contact.name,
      respondentPhone: contact.phone ?? cut(cell(r, "phone"), 40),
      tag,
      aspect: tag && /^(apr|msk)/.test(tag) ? aspect : null,
    });
  }
  return { rows, skipped };
}

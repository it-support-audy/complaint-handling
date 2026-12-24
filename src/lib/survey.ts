import { headerKey } from "./csv";

/** Survey units scored 1–5. Appointment and payment are only asked at Luxury clinics. */
export const SURVEY_UNITS = ["rcp", "dentist", "nurse", "appointment", "experience", "result", "clinic", "promoter", "payment", "patrel"] as const;
export type SurveyUnit = (typeof SURVEY_UNITS)[number];
export const LUXURY_ONLY: SurveyUnit[] = ["appointment", "payment"];
/** Shown on its own but not part of the clinic's average, as in the Summary of the survey sheets. */
export const OUTSIDE_AVG: string[] = ["patrel"] satisfies SurveyUnit[];

/** A branch average below this is shown in red. */
export const SURVEY_MIN_AVG = 4.8;
/** A response with any score at or below this needs review (any response can be raised as a complaint). */
export const SURVEY_LOW = 3;

export const SURVEY_TAGS = [
  "aprRcp",
  "aprNurse",
  "aprClinic",
  "aprDoctor",
  "aprMgmt",
  "mskRcp",
  "mskNurse",
  "mskClinic",
  "mskFacility",
  "mskDoctor",
  "mskMgmt",
  "neutral",
  "unidentified",
] as const;
export type SurveyTag = (typeof SURVEY_TAGS)[number];

/** What an appreciation / input is about (second-level label), with its chip colour. */
export const SURVEY_ASPECTS = [
  ["Environment", "#FAD4D4", "#8E1B1B"],
  ["Promo", "#FCDDC4", "#8A3D00"],
  ["Keramahan", "#FCEBB6", "#6B4E00"],
  ["Expansion", "#D9F2D0", "#24622A"],
  ["Marketing", "#CFE5FA", "#14508A"],
  ["Jadwal", "#D6E6EC", "#2F5160"],
  ["Treatment Progress", "#6B3FA0", "#FFFFFF"],
  ["Payment", "#EBDDF7", "#5B2C88"],
  ["System", "#7A4A12", "#FFFFFF"],
  ["Fasilitas", "#B3261E", "#FFFFFF"],
  ["Skill", "#4A3B25", "#FFFFFF"],
  ["Biaya", "#1E7F4F", "#FFFFFF"],
  ["Penjelasan", "#1D4F91", "#FFFFFF"],
  ["Snack", "#2F5D62", "#FFFFFF"],
  ["Parkir Sempit / Susah", "#3D3D3D", "#FFFFFF"],
] as const;
export const ASPECT_NAMES = SURVEY_ASPECTS.map((a) => a[0]) as string[];
export const aspectColors = (name: string) => {
  const a = SURVEY_ASPECTS.find((x) => x[0] === name);
  return a ? { background: a[1], color: a[2] } : { background: "#EEF4F5", color: "#3B4A52" };
};
/** Tagged (or raised as a complaint) answers no longer need review. */
export const needsReview = (r: { scores: Record<string, number>; tag: string | null; complaintId: string | null }) =>
  !r.tag && !r.complaintId && (minScore(r.scores) ?? 5) <= SURVEY_LOW;
export const isAppreciation = (tag: string | null | undefined) => Boolean(tag?.startsWith("apr"));
export const isInput = (tag: string | null | undefined) => Boolean(tag?.startsWith("msk"));

/** Column titles of the import template, in order. Matching ignores case, spaces and punctuation. */
export const SURVEY_COLUMNS: { key: string; title: string; aliases: string[] }[] = [
  { key: "timestamp", title: "Timestamp", aliases: ["tanggal", "waktu", "date"] },
  { key: "branch", title: "Cabang", aliases: ["branch", "klinik cabang", "cabang klinik"] },
  { key: "doctor", title: "Nama Dokter", aliases: ["dokter yang menangani", "doctor name", "nama dokter gigi"] },
  { key: "specialist", title: "Spesialis", aliases: ["specialist", "spesialisasi"] },
  { key: "rcp", title: "RCP", aliases: ["resepsionis", "receptionist"] },
  { key: "dentist", title: "Dokter Gigi", aliases: ["dentist", "dokter"] },
  { key: "nurse", title: "Perawat Gigi", aliases: ["perawat", "nurse", "dental nurse"] },
  { key: "appointment", title: "Appointment", aliases: ["janji temu"] },
  { key: "experience", title: "Experience", aliases: ["pengalaman"] },
  { key: "result", title: "Treatment Result", aliases: ["hasil perawatan", "hasil treatment"] },
  { key: "clinic", title: "Klinik", aliases: ["clinic", "kebersihan klinik"] },
  { key: "promoter", title: "Promotor", aliases: ["promoter"] },
  { key: "payment", title: "Pembayaran", aliases: ["payment", "kasir"] },
  { key: "patrel", title: "Patient Relation", aliases: ["patrel", "layanan patient relation"] },
  { key: "recommend", title: "Rekomendasi (0-10)", aliases: ["rekomendasi", "recommend", "nps"] },
  { key: "awareness", title: "Tahu dari mana", aliases: ["source of awareness", "sumber informasi", "tahu klinik dari mana"] },
  { key: "comment", title: "Saran & Kritik", aliases: ["saran dan kritik", "saran", "kritik", "comment", "masukan"] },
  { key: "name", title: "Nama", aliases: ["nama pasien", "nama lengkap", "name"] },
  { key: "phone", title: "No. HP", aliases: ["nomor hp", "no hp", "whatsapp", "no whatsapp", "phone"] },
];

/** Maps each template key to a column index of the file's header row (-1 when missing). */
export function matchColumns(header: string[]) {
  const keys = header.map(headerKey);
  const out: Record<string, number> = {};
  for (const c of SURVEY_COLUMNS) {
    const wanted = [c.title, ...c.aliases].map(headerKey);
    out[c.key] = keys.findIndex((k) => wanted.includes(k));
  }
  return out;
}

/** Average of the clinic units that were answered, or null. */
export function avgScore(scores: Record<string, number>) {
  const v = Object.entries(scores).filter(([u, n]) => !OUTSIDE_AVG.includes(u) && n >= 1 && n <= 5).map(([, n]) => n);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export const minScore = (scores: Record<string, number>) => {
  const v = Object.values(scores).filter((n) => n >= 1 && n <= 5);
  return v.length ? Math.min(...v) : null;
};

/** 0–10 answers to NPS: % promoters (9–10) minus % detractors (0–6). */
export function nps(values: number[]) {
  if (!values.length) return null;
  const pro = values.filter((v) => v >= 9).length;
  const det = values.filter((v) => v <= 6).length;
  return Math.round(((pro - det) / values.length) * 100);
}

export const fmtScore = (n: number | null, locale: string) => (n === null ? "—" : locale === "id" ? n.toFixed(2).replace(".", ",") : n.toFixed(2));

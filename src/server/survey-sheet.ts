import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, like, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { dayOrder, parseCsv, parseDateCell } from "@/lib/csv";
import { monthKey } from "@/lib/period";
import { SURVEY_UNITS, matchColumns } from "@/lib/survey";

const { surveyBatches, surveyResponses, branches, appSettings } = schema;

export const SHEET_KEY = "surveySheet";
export const SHEET_BATCH = "Google Sheets";
/** Opening Hasil survei re-reads the sheet when the last sync is older than this. */
export const SHEET_STALE_MS = 10 * 60_000;
const MAX_BYTES = 8_000_000;
/** A year of every branch is about 35,000 answers. */
const MAX_ROWS = 100_000;

export type SheetSetting = {
  /** Set for a branch's own sheet: every row belongs to that branch (no branch column needed). */
  branchId?: string | null;
  url: string;
  csvUrl: string;
  /** The user recorded as importer of synced rows (who connected the sheet). */
  byUserId: string;
  syncedAt: string | null;
  lastAdded: number;
  lastError: string | null;
};

/** One setting per connection: the shared sheet (branch column) and one per branch with its own sheet. */
const keyOf = (branchId?: string | null) => (branchId ? `${SHEET_KEY}:${branchId}` : SHEET_KEY);

/** Every connected sheet: the shared one first, then the branch sheets. */
export async function listSheetSettings(): Promise<SheetSetting[]> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(or(eq(appSettings.key, SHEET_KEY), like(appSettings.key, `${SHEET_KEY}:%`)));
  return rows
    .map((r) => ({ ...(r.value as SheetSetting), branchId: r.key === SHEET_KEY ? null : r.key.slice(SHEET_KEY.length + 1) }))
    .sort((a, b) => (a.branchId ? 1 : 0) - (b.branchId ? 1 : 0));
}

export async function saveSheetSetting(v: SheetSetting | null, branchId?: string | null) {
  const key = keyOf(v ? v.branchId : branchId);
  if (!v) await db.delete(appSettings).where(eq(appSettings.key, key));
  else await db.insert(appSettings).values({ key, value: v }).onConflictDoUpdate({ target: appSettings.key, set: { value: v } });
}

/**
 * Turns a Google Sheets link into its CSV export link. Accepts the normal editor link
 * (…/spreadsheets/d/<id>/edit#gid=<gid>, the sheet must be shared "anyone with the link") and the
 * "Publish to web" link (…/spreadsheets/d/e/<id>/pub…). Anything else is refused.
 */
export function sheetCsvUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com") return null;
  const pub = u.pathname.match(/^\/spreadsheets\/d\/e\/([\w-]{10,200})\/pub(html)?$/);
  if (pub) {
    const out = new URL(`https://docs.google.com/spreadsheets/d/e/${pub[1]}/pub`);
    out.searchParams.set("output", "csv");
    const gid = u.searchParams.get("gid");
    if (gid && /^\d{1,12}$/.test(gid)) out.searchParams.set("gid", gid);
    out.searchParams.set("single", "true");
    return out.toString();
  }
  const ed = u.pathname.match(/^\/spreadsheets\/d\/([\w-]{20,200})(\/.*)?$/);
  if (!ed) return null;
  const gid = (u.hash.match(/gid=(\d{1,12})/) ?? u.search.match(/gid=(\d{1,12})/))?.[1];
  return `https://docs.google.com/spreadsheets/d/${ed[1]}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
}

/** Google answers with redirects to googleusercontent.com; nothing else is followed. */
const allowedHost = (h: string) => h === "docs.google.com" || h.endsWith(".googleusercontent.com");

export async function fetchSheetCsv(csvUrl: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let url = csvUrl;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:" || !allowedHost(u.hostname)) return { ok: false, error: "survey.sheetErrHost" };
    let res: Response;
    try {
      res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { accept: "text/csv,*/*;q=0.5" }, cache: "no-store" });
    } catch {
      return { ok: false, error: "survey.sheetErrFetch" };
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) return { ok: false, error: "survey.sheetErrFetch" };
      url = new URL(next, u).toString();
      continue;
    }
    if (!res.ok) return { ok: false, error: res.status === 401 || res.status === 403 || res.status === 404 ? "survey.sheetErrAccess" : "survey.sheetErrFetch" };
    const type = res.headers.get("content-type") ?? "";
    // A sheet that is not shared answers with Google's sign-in page.
    if (type.includes("text/html")) return { ok: false, error: "survey.sheetErrAccess" };
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) return { ok: false, error: "survey.errFile" };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return { ok: false, error: "survey.errFile" };
    return { ok: true, text: new TextDecoder("utf-8").decode(buf) };
  }
  return { ok: false, error: "survey.sheetErrFetch" };
}

type Insert = typeof surveyResponses.$inferInsert;

/**
 * Reads survey answers out of CSV rows (header row first). Rows are matched to branches by name or
 * code; rows without a known branch or without any 1–5 score are skipped. With `fixedBranchId`
 * (a branch's own sheet) every row belongs to that branch and no branch column is needed.
 * An answer counts for the month of its timestamp. With `needTime` rows without one are left out
 * (`noTime`); otherwise they count as given now.
 */
export async function parseSurveyRows(rows: string[][], { fixedBranchId, needTime = false }: { fixedBranchId?: string | null; needTime?: boolean } = {}) {
  const col = matchColumns(rows[0] ?? []);
  if (rows.length > MAX_ROWS + 1) return { ok: false as const, error: "survey.errRows" };
  if (needTime && col.timestamp < 0) return { ok: false as const, error: "survey.errTimeCol" };
  if (col.branch < 0 && !fixedBranchId) return { ok: false as const, error: "survey.errBranchCol" };
  const all = await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches);
  const byKey = new Map<string, string>();
  for (const b of all) {
    byKey.set(b.name.trim().toLowerCase(), b.id);
    byKey.set(b.code.trim().toLowerCase(), b.id);
  }
  const unknown = new Set<string>();
  let skipped = 0;
  let noTime = 0;
  const cell = (r: string[], k: string) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
  const order = dayOrder(rows.slice(1).map((r) => cell(r, "timestamp")));
  const values: (Omit<Insert, "batchId"> & { month: string; precision: Precision })[] = [];
  for (const r of rows.slice(1)) {
    if (r.every((c) => !c.trim())) continue;
    const branchName = fixedBranchId ? fixedBranchId : cell(r, "branch");
    const branchId = fixedBranchId ?? byKey.get(branchName.toLowerCase());
    if (!branchId) {
      if (branchName) unknown.add(branchName);
      skipped++;
      continue;
    }
    const scores: Record<string, number> = {};
    for (const u of SURVEY_UNITS) {
      const n = Number(cell(r, u).replace(",", "."));
      if (n >= 1 && n <= 5) scores[u] = Math.round(n * 100) / 100;
    }
    if (!Object.keys(scores).length) {
      skipped++;
      continue;
    }
    const stampRaw = cell(r, "timestamp");
    const time = stampRaw ? parseDateCell(stampRaw, order) : null;
    if (!time && needTime) {
      noTime++;
      continue;
    }
    const submittedAt = time ?? new Date();
    const clock = stampRaw.match(/[ T,]\d{1,2}[:.]\d{2}(?:[:.](\d{2}))?/);
    const rec = Number(cell(r, "recommend"));
    const name = cell(r, "name").slice(0, 120) || null;
    const phone = cell(r, "phone").slice(0, 40) || null;
    values.push({
      branchId,
      month: monthKey(submittedAt),
      submittedAt,
      precision: clock?.[1] ? "second" : clock ? "minute" : "day",
      doctorName: cell(r, "doctor").slice(0, 120) || null,
      specialist: cell(r, "specialist").slice(0, 40) || null,
      scores,
      recommend: cell(r, "recommend") !== "" && rec >= 0 && rec <= 10 ? Math.round(rec) : null,
      awareness: cell(r, "awareness").slice(0, 120) || null,
      comment: cell(r, "comment").slice(0, 4000) || null,
      respondentName: name,
      respondentPhone: phone,
      // One Google Form answer = one timestamp; with branch and respondent it identifies the row
      // even when the sheet is re-sorted or a comment is corrected later.
      sourceKey: createHash("sha256").update([stampRaw, branchName.toLowerCase(), name ?? "", phone ?? "", JSON.stringify(scores)].join("\u001f")).digest("hex").slice(0, 40),
    });
  }
  return { ok: true as const, values, skipped, noTime, unknown: [...unknown].slice(0, 10) };
}

/** How exact a timestamp in a CSV is; Google Forms gives seconds, a file edited in Excel often only minutes. */
type Precision = "second" | "minute" | "day";
const STEP: Record<Precision, number> = { second: 1000, minute: 60_000, day: 86_400_000 };
const WIB = 7 * 3_600_000;
const slot = (at: number, p: Precision) => Math.floor((at + WIB) / STEP[p]);

/**
 * Adds the answers of a CSV file, each to the month of its timestamp. Answers that are already here,
 * from an earlier file or a connected spreadsheet, are recognised by branch and time and left as they are.
 * Every month gets its own entry in the import list.
 */
export async function importSurveyCsv(text: string, fileName: string, userId: string) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { ok: false as const, error: "survey.errEmpty" };
  const parsed = await parseSurveyRows(rows, { needTime: true });
  if (!parsed.ok) return parsed;
  const { values, skipped, noTime, unknown } = parsed;
  if (!values.length) return { ok: false as const, error: noTime ? "survey.errTimeCol" : "survey.errNoRows" };
  const times = values.map((v) => v.submittedAt.getTime()).sort((a, b) => a - b);
  const DAY = STEP.day;
  const result = await db.transaction(async (tx) => {
    // The same file sent twice at once must not be stored twice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('survey-csv'))`);
    const have = await tx
      .select({ id: surveyResponses.id, branchId: surveyResponses.branchId, at: surveyResponses.submittedAt, scores: surveyResponses.scores, name: surveyResponses.respondentName })
      .from(surveyResponses)
      .where(
        and(
          inArray(surveyResponses.branchId, [...new Set(values.map((v) => v.branchId))]),
          gte(surveyResponses.submittedAt, new Date(times[0] - DAY)),
          lt(surveyResponses.submittedAt, new Date(times[times.length - 1] + DAY)),
        ),
      );
    const index = new Map<string, typeof have>();
    const put = (key: string, h: (typeof have)[number]) => {
      const list = index.get(key);
      if (list) list.push(h);
      else index.set(key, [h]);
    };
    const levels = [...new Set(values.map((v) => v.precision))];
    for (const h of have) for (const p of levels) put(`${p} ${h.branchId} ${slot(h.at.getTime(), p)}`, h);
    // A stored fraction of a second may have been rounded up in the file; looked at last.
    if (levels.includes("second")) for (const h of have) if (h.at.getTime() % 1000) put(`second ${h.branchId} ${slot(h.at.getTime(), "second") + 1}`, h);
    const used = new Set<string>();
    const isHere = (v: (typeof values)[number]) => {
      const hit = index.get(`${v.precision} ${v.branchId} ${slot(v.submittedAt.getTime(), v.precision)}`)?.find((h) => {
        if (used.has(h.id)) return false;
        if (v.precision === "second") return true;
        // Several patients can answer in the same minute or day, so the answer itself must be the same too.
        const sameName = !h.name || !v.respondentName || h.name.toLowerCase() === v.respondentName.toLowerCase();
        return sameName && Object.entries(v.scores).every(([u, n]) => h.scores[u] === undefined || h.scores[u] === n);
      });
      if (hit) used.add(hit.id);
      return Boolean(hit);
    };
    const byMonth = new Map<string, Omit<Insert, "batchId">[]>();
    for (const v of values) {
      if (isHere(v)) continue;
      // The fingerprint is only for sheet sync.
      const list = byMonth.get(v.month) ?? [];
      list.push({ ...v, sourceKey: null });
      byMonth.set(v.month, list);
    }
    const months: Record<string, number> = {};
    for (const [month, list] of [...byMonth].sort(([a], [b]) => a.localeCompare(b))) {
      const [batch] = await tx.insert(surveyBatches).values({ month, fileName: fileName.slice(0, 200), rowCount: list.length, importedById: userId }).returning({ id: surveyBatches.id });
      for (let i = 0; i < list.length; i += 500) await tx.insert(surveyResponses).values(list.slice(i, i + 500).map((v) => ({ ...v, batchId: batch.id })));
      months[month] = list.length;
    }
    return { months, known: used.size };
  });
  return { ok: true as const, ...result, imported: Object.values(result.months).reduce((a, b) => a + b, 0), skipped, noTime, unknown };
}

/** Adds the sheet rows that are not in the database yet. Tags and aspects already set are kept. */
export async function syncSurveySheet(setting: SheetSetting) {
  let batchName = SHEET_BATCH;
  if (setting.branchId) {
    const [b] = await db.select({ name: branches.name }).from(branches).where(eq(branches.id, setting.branchId));
    if (!b) return { ok: false as const, error: "common.forbidden" };
    batchName = `${SHEET_BATCH} · ${b.name}`;
  }
  const got = await fetchSheetCsv(setting.csvUrl);
  if (!got.ok) return { ok: false as const, error: got.error };
  const rows = parseCsv(got.text);
  if (rows.length < 2) return { ok: true as const, added: 0, skipped: 0, unknown: [] as string[] };
  const parsed = await parseSurveyRows(rows, { fixedBranchId: setting.branchId });
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const keys = parsed.values.map((v) => v.sourceKey!);
  const have = new Set<string>();
  for (let i = 0; i < keys.length; i += 1000) {
    const part = keys.slice(i, i + 1000);
    const found = await db
      .select({ k: surveyResponses.sourceKey })
      .from(surveyResponses)
      .where(and(isNotNull(surveyResponses.sourceKey), inArray(surveyResponses.sourceKey, part)));
    found.forEach((f) => have.add(f.k!));
  }
  const fresh = [...new Map(parsed.values.filter((v) => !have.has(v.sourceKey!)).map((v) => [v.sourceKey, v])).values()];
  let added = 0;
  const byMonth = new Map<string, typeof fresh>();
  for (const v of fresh) byMonth.set(v.month, [...(byMonth.get(v.month) ?? []), v]);
  for (const [month, list] of byMonth) {
    await db.transaction(async (tx) => {
      let [batch] = await tx
        .select({ id: surveyBatches.id })
        .from(surveyBatches)
        .where(and(eq(surveyBatches.month, month), eq(surveyBatches.fileName, batchName)));
      if (!batch) [batch] = await tx.insert(surveyBatches).values({ month, fileName: batchName, rowCount: 0, importedById: setting.byUserId }).returning({ id: surveyBatches.id });
      let n = 0;
      for (let i = 0; i < list.length; i += 500) {
        const ins = await tx
          .insert(surveyResponses)
          .values(list.slice(i, i + 500).map((v) => ({ ...v, batchId: batch.id })))
          .onConflictDoNothing({ target: surveyResponses.sourceKey })
          .returning({ id: surveyResponses.id });
        n += ins.length;
      }
      await tx
        .update(surveyBatches)
        .set({ rowCount: sql`${surveyBatches.rowCount} + ${n}`, importedAt: new Date() })
        .where(eq(surveyBatches.id, batch.id));
      added += n;
    });
  }
  return { ok: true as const, added, skipped: parsed.skipped, unknown: parsed.unknown };
}

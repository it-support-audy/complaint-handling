/**
 * Tests for the survey spreadsheets (src/lib/survey-tabs.ts, src/server/survey-workbook.ts):
 * in-memory PGlite, fake Google, made-up answers.
 * Run: npm test
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { avgScore, needsReview } from "@/lib/survey";
import { branchMatcher, cellDate, formColumns, readTab, splitContact, tabMonth, tabTitle } from "@/lib/survey-tabs";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
process.env.AUTH_SECRET = "test-secret";

let m: typeof import("./survey-workbook");
let integ: typeof import("./integrations");
let dbMod: typeof import("@/db");
let orm: typeof import("drizzle-orm");
let userId = "";
const branch: Record<string, string> = {};

const HEAD = [
  "Cap waktu",
  "Resepsionis ramah, informatif, dan memberikan pelayanan yang baik.\nThe receptionist",
  "Dokter gigi sangat care, komunikatif, dan informatif",
  "Perawat memberikan pelayanan dengan ramah",
  "Proses perawatan berjalan dengan menyenangkan. \nThe treatment",
  "Anda senang dengan hasil perawatan gigi dari Audy Dental.",
  "Klinik bersih dan nyaman.\nThe clinic is clean",
  "Anda akan merekomendasikan AUDY Dental kepada keluarga",
  "Dokter gigi yang menangani Anda adalah\nThe dentist who",
  "Saran dan Kritik (Jika ada keluhan, mohon cantumkan nama)",
  "Darimana Anda mengetahui Audy Dental?",
  "Nama pasien dan nomor telepon yang terdaftar",
  "Seberapa puas Anda dengan layanan Patient Relation?How",
  "Column 1",
  "Sub- Jenis Apresiasi dan masukan",
];
/** Clock time in the sheet → the number Google Sheets keeps for it. */
const at = (iso: string) => Date.parse(`${iso}Z`) / 86_400_000 + 25_569;
const answer = (iso: string, who: string, more: { score?: number; comment?: string; tag?: string; aspect?: string } = {}) => [at(iso), more.score ?? 5, 5, 5, 5, 5, 5, 5, "drg. Uji", more.comment ?? "", "Instagram", who, 4, more.tag ?? "", more.aspect ?? ""];

const google = { title: "HASIL SURVEY - 2026", tabs: {} as Record<string, unknown[][]>, fail: null as Response | null, asked: [] as string[] };
const err = (status: number, message: string) => Response.json({ error: { code: status, message } }, { status });
globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input));
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "t" });
  if (google.fail) return google.fail.clone();
  if (url.pathname.includes("/0000")) return err(404, "Requested entity was not found.");
  if (!url.pathname.endsWith("values:batchGet")) return Response.json({ properties: { title: google.title }, sheets: Object.keys(google.tabs).map((title) => ({ properties: { title, sheetType: "GRID" } })) });
  return Response.json({
    valueRanges: url.searchParams.getAll("ranges").map((r) => {
      const [, title, head] = r.match(/^'(.*)'(!1:1)?$/)!;
      const rows = google.tabs[title.replace(/''/g, "'")];
      if (!head) google.asked.push(title);
      return { values: head ? rows.slice(0, 1) : rows };
    }),
  });
}) as typeof fetch;

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg";
const rows = () => dbMod.db.select().from(dbMod.schema.surveyResponses).orderBy(dbMod.schema.surveyResponses.submittedAt);
const book = async () => (await m.listWorkbooks())[0];
const month = async (n = 0) => (await import("@/lib/period")).shiftMonth((await import("@/lib/period")).monthKey(), n);
const NAMES = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const tab = (name: string, key: string) => `${name} (${NAMES[Number(key.slice(5)) - 1]} ${key.slice(0, 4)})`;

before(async () => {
  dbMod = await import("@/db");
  orm = await import("drizzle-orm");
  m = await import("./survey-workbook");
  integ = await import("./integrations");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { db, schema } = dbMod;
  await migrate(db, { migrationsFolder: "drizzle" });
  const [role] = await db.insert(schema.roles).values({ key: "r", name: "R", scope: "all", permissions: {} }).returning();
  [{ id: userId }] = await db.insert(schema.users).values({ name: "U", email: "u@survey.test", passwordHash: "x", roleId: role.id }).returning();
  for (const [code, name] of [["KNG", "Kuningan"], ["KRW", "Karawaci"], ["KRG", "Karawang"], ["PIK", "Pantai Indah Kapuk"]]) [{ id: branch[name] }] = await db.insert(schema.branches).values({ code, name }).returning();
});

beforeEach(async () => {
  const { db, schema } = dbMod;
  await db.delete(schema.surveyBatches);
  await db.delete(schema.appSettings);
  Object.assign(google, { title: "HASIL SURVEY - 2026", tabs: {}, fail: null, asked: [] });
  const { seal } = await import("./secret-box");
  await integ.saveIntegrations({ gbp: { clientId: "x.apps.googleusercontent.com", clientSecret: seal("s"), secretHint: "" } });
  assert.equal((await m.connectSheets("r", "baca@audy.test")).ok, true);
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

test("tab titles: branch, month and year, also when cut off or only in the spreadsheet title", () => {
  assert.deepEqual(tabTitle("Kuningan (Desember 2026)"), { name: "Kuningan", month: 12, year: 2026 });
  assert.deepEqual(tabTitle("Cibubur (september 2026)"), { name: "Cibubur", month: 9, year: 2026 });
  assert.deepEqual(tabTitle("Bintaro Sektor 9"), { name: "Bintaro Sektor 9", month: null, year: null });
  assert.equal(tabMonth("Pantai Indah Kapuk (Desember 20", "HASIL SURVEY - 2026"), "2026-12");
  assert.equal(tabMonth("Kelapa Gading Boulevard (Desemb", "HASIL SURVEY - 2026"), "2026-12");
  assert.equal(tabMonth("Kuningan", "Hasil Survey Januari 2027"), "2027-01");
  assert.equal(tabMonth("Kuningan", "Hasil Survey"), null);
});

test("branches are found by name, never by code", () => {
  const of = branchMatcher(Object.entries(branch).map(([name, id]) => ({ id, name })), { tokobaru: "x" });
  assert.equal(of("Karawang"), branch.Karawang);
  assert.equal(of("KRW"), null);
  assert.equal(of("PIK"), branch["Pantai Indah Kapuk"]);
  assert.equal(of("Audy Dental Kuningan"), branch.Kuningan);
  assert.equal(of("Toko Baru"), "x");
});

test("columns are found by question, in any order; recaps are no survey", () => {
  assert.equal(formColumns(HEAD)?.patrel, 12);
  assert.equal(formColumns(["Kolom 1", ...HEAD.slice(1)])?.timestamp, 0);
  const cipete = formColumns(["Timestamp", "Proses pembuatan appointment mudah dan cepat", "Resepsionis ramah", "Penjelasan dokter mudah dipahami", "Proses perawatan minim rasa sakit", "Perawat gigi melayani", "Klinik bersih", "Proses pembayaran mudah"]);
  assert.deepEqual([cipete?.appointment, cipete?.rcp, cipete?.dentist, cipete?.result, cipete?.nurse, cipete?.payment, cipete?.experience], [1, 2, 3, 4, 5, 7, undefined]);
  assert.equal(formColumns(["id", "code", "branch"]), null);
});

test("cells: time in WIB, name and phone apart, labels found by their text", () => {
  assert.equal(cellDate(at("2026-12-03T14:05:06.250"))?.toISOString(), "2026-12-03T07:05:06.250Z");
  assert.deepEqual(splitContact("Budi Santoso 0812-3456-7890"), { name: "Budi Santoso", phone: "081234567890" });
  assert.deepEqual(splitContact("+62 812 3456 7890 / Budi"), { name: "Budi", phone: "081234567890" });
  assert.deepEqual(splitContact(81234567890), { name: null, phone: "081234567890" });
  assert.deepEqual(splitContact("Anak Budi"), { name: "Anak Budi", phone: null });
  const t = readTab([HEAD, answer("2026-12-01T10:00:00", "A", { tag: "Masukan Klinik / Fasilitas", aspect: "Parkir Sempit / Susah" }), answer("2026-12-01T10:01:00", "B", { tag: "Masukan Klinik / Fasilitas", aspect: "Snack" }), answer("2026-12-01T10:02:00", "C", { tag: "di fu" }), ["", 5, 5], [], [at("2026-12-01T11:00:00")]])!;
  assert.deepEqual(t.rows.map((r) => [r.tag, r.aspect]), [["mskFacility", "Parkir Sempit / Susah"], ["mskClinic", "Snack"], [null, null]]);
  assert.equal(t.skipped, 2);
});

test("the Patient Relation score is not part of the average, but a low one needs review", () => {
  assert.equal(avgScore({ rcp: 5, dentist: 4, patrel: 1 }), 4.5);
  assert.equal(needsReview({ scores: { rcp: 5, patrel: 2 }, tag: null, complaintId: null }), true);
});

test("every tab goes to its branch and month; reading again adds nothing", async () => {
  const [now, before, old] = [await month(), await month(-1), await month(-4)];
  google.tabs = { "Summary Desember": [["x"]], [tab("Kuningan", now)]: [HEAD, answer(`${now}-01T10:00:00.5`, "A"), answer(`${now}-01T10:00:01`, "B")], [tab("PIK", before)]: [HEAD, answer(`${now}-01T00:10:00`, "C")], [tab("Karawang", old)]: [HEAD, answer(`${old}-05T10:00:00`, "D")] };
  assert.deepEqual(await m.connectWorkbook(ID, userId, 20_000), { ok: true, added: 4, updated: 0, left: 0, title: google.title });
  const got = await rows();
  // The month is that of the tab, also for an answer given after the month ended.
  assert.deepEqual(new Set(got.map((r) => `${r.branchId} ${r.month}`)), new Set([`${branch.Kuningan} ${now}`, `${branch["Pantai Indah Kapuk"]} ${before}`, `${branch.Karawang} ${old}`]));
  google.asked = [];
  assert.deepEqual(await m.syncWorkbooks("auto", 20_000), { added: 0, updated: 0, left: 0, error: null });
  assert.deepEqual(google.asked.sort(), [tab("Kuningan", now), tab("PIK", before)].sort(), "old months are read once");
  assert.equal((await m.syncWorkbooks("full", 20_000)).added, 0);
  assert.equal((await rows()).length, 4);
});

test("what disappears from the sheet, and the connection itself, never removes an answer", async () => {
  const now = await month();
  google.tabs = { [tab("Kuningan", now)]: [HEAD, answer(`${now}-01T10:00:00`, "A 081234567890", { comment: "Bagus" }), answer(`${now}-02T10:00:00`, "B")] };
  await m.connectWorkbook(ID, userId, 20_000);
  google.tabs = { [tab("Kuningan", now)]: [HEAD, answer(`${now}-01T10:00:00`, "", { score: 3 })] };
  assert.deepEqual(await m.syncWorkbooks("full", 20_000), { added: 0, updated: 1, left: 0, error: null });
  let got = await rows();
  assert.deepEqual([got.length, got[0].scores.rcp, got[0].comment, got[0].respondentPhone], [2, 3, "Bagus", "081234567890"]);
  google.fail = err(404, "Requested entity was not found.");
  assert.equal((await m.syncWorkbooks("full", 20_000)).error, "survey.bookMissing");
  assert.equal((await m.removeWorkbook(ID))?.counts[now], 1);
  assert.deepEqual(await m.listWorkbooks(), []);
  got = await rows();
  assert.equal(got.length, 2);
  // Connected again, it goes on where it was.
  google.fail = null;
  await m.connectWorkbook(ID, userId, 20_000);
  assert.equal((await rows()).length, 2);
});

test("labels: the sheet fills empty ones, the app's own stay", async () => {
  const { db, schema } = dbMod;
  const now = await month();
  const t = tab("Kuningan", now);
  google.tabs = { [t]: [HEAD, answer(`${now}-01T10:00:00`, "A"), answer(`${now}-02T10:00:00`, "B")] };
  await m.connectWorkbook(ID, userId, 20_000);
  const [a, b] = await rows();
  await db.update(schema.surveyResponses).set({ tag: "neutral" }).where(orm.eq(schema.surveyResponses.id, a.id));
  google.tabs = { [t]: [HEAD, answer(`${now}-01T10:00:00`, "A", { tag: "Masukan RCP", aspect: "Keramahan" }), answer(`${now}-02T10:00:00`, "B", { tag: "Apresiasi Dokter", aspect: "Skill" })] };
  await m.syncWorkbooks("auto", 20_000);
  const got = await rows();
  assert.deepEqual(got.map((r) => [r.id, r.tag, r.aspect]), [[a.id, "neutral", null], [b.id, "aprDoctor", "Skill"]]);
});

test("answers imported from CSV before are recognised, keep their label and are completed", async () => {
  const { db, schema } = dbMod;
  const now = await month();
  const [batch] = await db.insert(schema.surveyBatches).values({ month: now, fileName: "lama.csv", rowCount: 1, importedById: userId }).returning();
  await db.insert(schema.surveyResponses).values({ batchId: batch.id, branchId: branch.Kuningan, month: now, submittedAt: new Date(`${now}-01T10:00:07+07:00`), scores: { rcp: 5 }, tag: "aprRcp" });
  google.tabs = { [tab("Kuningan", now)]: [HEAD, answer(`${now}-01T10:00:07.812`, "A")], [tab("Karawang", now)]: [HEAD, answer(`${now}-01T10:00:07.300`, "B")] };
  assert.deepEqual(await m.connectWorkbook(ID, userId, 20_000), { ok: true, added: 1, updated: 1, left: 0, title: google.title });
  const mine = (await rows()).filter((r) => r.branchId === branch.Kuningan);
  assert.deepEqual([mine.length, mine[0].tag, mine[0].scores.patrel], [1, "aprRcp", 4]);
  assert.equal((await m.syncWorkbooks("auto", 20_000)).updated, 0);
});

test("an unknown branch is reported, not guessed; naming it once reads its tabs", async () => {
  const now = await month();
  google.tabs = { [tab("Cabang Baru", now)]: [HEAD, answer(`${now}-01T10:00:00`, "A")], [tab("Uji Coba", now)]: [HEAD], Catatan: [["bebas"]], [tab("Kuningan", now)]: [HEAD] };
  await m.connectWorkbook(ID, userId, 20_000);
  assert.deepEqual((await book()).unknown, { "Cabang Baru": [now], "Uji Coba": [now] });
  assert.equal((await rows()).length, 0);
  await m.nameTab("Cabang Baru", branch.Karawaci);
  await m.nameTab("Uji Coba", m.SKIP_TAB);
  assert.equal((await m.syncWorkbooks("rest", 20_000)).added, 1);
  assert.equal((await rows())[0].branchId, branch.Karawaci);
  await m.syncWorkbooks("full", 20_000);
  assert.deepEqual((await book()).unknown, {});
});

test("several spreadsheets, one per month and without a month in the tab names", async () => {
  const [now, before] = [await month(), await month(-1)];
  google.title = `Survey ${NAMES[Number(before.slice(5)) - 1]} ${before.slice(0, 4)}`;
  google.tabs = { Kuningan: [HEAD, answer(`${before}-03T10:00:00`, "A")] };
  await m.connectWorkbook(ID, userId, 20_000);
  google.title = "Survey terbaru";
  google.tabs = { Kuningan: [HEAD, answer(`${now}-03T10:00:00`, "B")] };
  await m.connectWorkbook(`${ID}2`, userId, 20_000);
  assert.deepEqual((await rows()).map((r) => r.month), [before, now]);
  assert.equal((await m.listWorkbooks()).length, 2);
});

test("a run that is cut short goes on where it stopped", async () => {
  const keys = await Promise.all([0, -1, -2].map(month));
  google.tabs = Object.fromEntries(keys.map((k) => [tab("Kuningan", k), [HEAD, answer(`${k}-02T10:00:00`, k)]]));
  const first = await m.connectWorkbook(ID, userId, -1);
  assert.deepEqual([first.ok && first.left, (await book()).pending.length], [3, 3]);
  const rest = await m.syncWorkbooks("rest", 20_000);
  assert.deepEqual([rest.added, rest.left, (await book()).pending], [3, 0, []]);
});

test("Google's refusals are explained; a spreadsheet that cannot be opened is not connected", async () => {
  google.fail = err(400, "This operation is not supported for this document");
  assert.deepEqual(await m.connectWorkbook(ID, userId, 20_000), { ok: false, error: "integ.code.sheetsExcel" });
  google.fail = err(403, "The caller does not have permission");
  assert.deepEqual(await m.connectWorkbook(ID, userId, 20_000), { ok: false, error: "survey.bookMissing" });
  assert.deepEqual(await m.listWorkbooks(), []);
  google.fail = err(403, "Request had insufficient authentication scopes.");
  assert.equal((await m.checkSheets())?.code, "sheetsScope");
  google.fail = err(403, "Google Sheets API has not been used in project 1 before or it is disabled.");
  assert.equal((await m.checkSheets())?.code, "apiDisabled");
  await integ.saveIntegrations({});
  assert.deepEqual(await m.connectWorkbook(ID, userId, 20_000), { ok: false, error: "survey.bookNoAccount" });
  assert.equal(m.workbookId("https://docs.google.com/spreadsheets/d/e/2PACX-1vAbCdEfGhIjKlMnOp/pubhtml"), null);
  assert.equal(m.workbookId(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1#gid=1`), ID);
  assert.equal(m.workbookId(`https://contoh.test/spreadsheets/d/${ID}/edit`), null);
});

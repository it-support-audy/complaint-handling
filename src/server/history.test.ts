/**
 * Which closed cases Riwayat komplain holds, and which ones the reports count, on an in-memory PGlite database.
 * Run: npm test
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { CurrentUser } from "./session";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;

const DAY = "2026-03-10";
const MONTH = DAY.slice(0, 7);
let branchId = "";
let spv = "";
let history: typeof import("./history");
let queries: typeof import("./queries");
let raport: typeof import("./raport");

const viewer = { id: "00000000-0000-4000-8000-000000000001", branchIds: [], areaId: null, openOnlyAssigned: false, role: { scope: "all", dataView: {} } } as unknown as CurrentUser;
const F = { win: { from: DAY, to: DAY, exDays: [] as number[], exMonths: [] as number[] } };
const names = (rows: { summary: string }[]) => rows.map((r) => r.summary).sort();

before(async () => {
  const { db, schema } = await import("@/db");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db, { migrationsFolder: "drizzle" });
  history = await import("./history");
  queries = await import("./queries");
  raport = await import("./raport");
  const [role] = await db.insert(schema.roles).values({ key: "spv", name: "SPV", scope: "branch", permissions: {} }).returning();
  const [u] = await db.insert(schema.users).values({ name: "SPV", email: "spv@test", passwordHash: "x", roleId: role.id, team: "branch" }).returning();
  spv = u.id;
  const [b] = await db.insert(schema.branches).values({ code: "CPT", name: "Cipete", spvUserId: spv }).returning();
  branchId = b.id;
  const [p] = await db.insert(schema.patients).values({ name: "Pasien" }).returning();
  const at = new Date(`${DAY}T05:00:00Z`);
  const add = async (summary: string, report?: { classification: string; score: number; verified: boolean }) => {
    const [c] = await db
      .insert(schema.complaints)
      .values({
        code: summary.slice(0, 20),
        summary,
        chronologyText: "x",
        source: "ots",
        category: "clinical",
        severity: "mild",
        priority: "medium",
        patientId: p.id,
        branchId,
        createdById: spv,
        createdAt: at,
        resolveDueAt: new Date(at.getTime() + 86_400_000),
        // The unobjective case was closed late, so counting it would show in "responsive".
        ...(report ? { status: "closed" as const, stage: 3, closedAt: new Date(at.getTime() + (report.classification === "Unobjective" ? 5 : 0) * 86_400_000) } : {}),
      })
      .returning();
    await db.insert(schema.stageLog).values({ complaintId: c.id, stage: 2, byUserId: spv, createdAt: at });
    if (!report) return;
    await db.insert(schema.completions).values({
      complaintId: c.id,
      classification: report.classification,
      paymentMethod: "non_insurance",
      patientType: "old",
      patientResponse: "pos",
      chronologyText: "x",
      solutionType: "apology",
      solutionDate: DAY,
      solutionText: "x",
      scoreCompleteness: 0,
      scoreResolved: 0,
      scoreFeedback: 0,
      scoreTotal: report.score,
      completedById: spv,
      completedAt: at,
      verifiedAt: report.verified ? at : null,
    });
  };
  await add("berjalan");
  await add("menunggu", { classification: "Mild", score: 100, verified: false });
  await add("hard", { classification: "Hard", score: 80, verified: true });
  await add("unobjective", { classification: "Unobjective", score: 10, verified: true });
});

after(() => {
  // PGlite keeps the event loop alive otherwise.
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

test("Riwayat komplain holds a case only once it is closed and verified", async () => {
  const rows = await history.fetchHistory(viewer, F, { verified: true });
  assert.deepEqual(names(rows), ["hard", "unobjective"]);
  assert.deepEqual(names(rows.filter(history.isUnobjective)), ["unobjective"]);
  assert.equal(rows.find((r) => r.summary === "hard")?.classification, "Hard");
});

test("Insight still reads every case, also the running and unverified ones", async () => {
  assert.deepEqual(names(await history.fetchHistory(viewer, F)), ["berjalan", "hard", "menunggu", "unobjective"]);
});

test("days and months left out of the date filter are Jakarta days", async () => {
  const weekday = new Date(`${DAY}T00:00:00Z`).getUTCDay();
  const without = async (ex: { exDays?: number[]; exMonths?: number[] }) => (await history.fetchHistory(viewer, { win: { ...F.win, ...ex } })).length;
  assert.equal(await without({ exDays: [weekday] }), 0);
  assert.equal(await without({ exMonths: [Number(DAY.slice(5, 7))] }), 0);
  assert.equal(await without({ exDays: [(weekday + 6) % 7, (weekday + 1) % 7], exMonths: [1, 12] }), 4);
});

test("the dashboard leaves unobjective complaints out; My cases does not filter", async () => {
  assert.deepEqual(names(await queries.fetchComplaints(viewer, { mod: "dash", counted: true })), ["berjalan", "hard", "menunggu"]);
  assert.equal((await queries.fetchComplaints(viewer, { mod: "mine" })).length, 4);
});

test("Raport Clinic counts neither an unobjective complaint nor its handling score", async () => {
  const [r] = await raport.raportRows(MONTH, [branchId]);
  assert.equal(r.complaints, 3);
  assert.equal(r.handling, 90);
  const [s] = await raport.spvBoards(MONTH, [branchId]);
  assert.equal(s.ots, 3);
  assert.equal(s.handled, 3);
  // On time: 2 of 3 (the running case is past its deadline).
  assert.equal(s.responsive, 67);
});

test("the history link and export keep the unobjective list", () => {
  const f = history.readHistoryFilter({ list: "unobjective", period: "year" });
  assert.equal(f.unobjective, true);
  assert.equal(new URLSearchParams(history.historyQuery(f)).get("list"), "unobjective");
  assert.equal(new URLSearchParams(history.historyQuery({ ...f, unobjective: false })).get("list"), null);
});

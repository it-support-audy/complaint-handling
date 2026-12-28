/**
 * What the data scope of a role leaves open: branches, patients of other branches and sessions, on an in-memory PGlite database.
 * Run: npm test
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { maskPhone } from "@/lib/patient-match";
import { logError } from "./log";
import type { CurrentUser } from "./session";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
process.env.AUTH_SECRET = "test-secret";

let branchesForUser: typeof import("./queries").branchesForUser;
let searchPatients: typeof import("./patient-search").searchPatients;
let one = "";
let two = "";
let area = "";

const user = (scope: string, branchIds: string[] = [], areaId: string | null = null) => ({ id: "00000000-0000-4000-8000-000000000001", branchIds, areaId, role: { scope } }) as unknown as CurrentUser;
const names = async (u: CurrentUser) => (await branchesForUser(u)).map((b) => b.name);

before(async () => {
  const { db, schema } = await import("@/db");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db, { migrationsFolder: "drizzle" });
  ({ branchesForUser } = await import("./queries"));
  ({ searchPatients } = await import("./patient-search"));
  const [a] = await db.insert(schema.areas).values({ name: "Barat" }).returning();
  area = a.id;
  const [b1, b2] = await db.insert(schema.branches).values([{ code: "ONE", name: "Satu", areaId: a.id }, { code: "TWO", name: "Dua" }]).returning();
  [one, two] = [b1.id, b2.id];
  const [role] = await db.insert(schema.roles).values({ key: "t", name: "T", scope: "all", permissions: {} }).returning();
  const [u] = await db.insert(schema.users).values({ name: "T", email: "t@test", passwordHash: "x", roleId: role.id, team: "branch" }).returning();
  const add = async (name: string, phone: string, mrNumber: string, branchId: string | null) => {
    const [p] = await db.insert(schema.patients).values({ name, phone, mrNumber }).returning();
    if (!branchId) return;
    await db.insert(schema.complaints).values({
      code: mrNumber, summary: "x", source: "ots", category: "clinical", severity: "mild", priority: "medium", patientId: p.id, branchId, createdById: u.id, resolveDueAt: new Date(), stage: 0,
    });
  };
  await add("Contoh Satu", "0812-1111-2222", "MR-1", one);
  await add("Contoh Dua", "+62 813 3333 4444", "MR-2", two);
  await add("Contoh Lepas", "0814-5555-6666", "MR-3", null);
});

test("branches follow the data scope; without a branch or area there are none", async () => {
  assert.deepEqual(await names(user("all")), ["Dua", "Satu"]);
  assert.deepEqual(await names(user("area", [], area)), ["Satu"]);
  assert.deepEqual(await names(user("area")), []);
  for (const scope of ["branch", "own"]) {
    assert.deepEqual(await names(user(scope, [two])), ["Dua"]);
    assert.deepEqual(await names(user(scope)), []);
  }
});

test("patients of other branches are found, with a masked phone number", async () => {
  const found = async (q: string, ids: string[] | null) => (await searchPatients(q, ids)).map((p) => `${p.name}|${p.phone}|${p.mrNumber}|${p.other}`);
  assert.deepEqual(await found("contoh", null), ["Contoh Dua|+62 813 3333 4444|MR-2|false", "Contoh Lepas|0814-5555-6666|MR-3|false", "Contoh Satu|0812-1111-2222|MR-1|false"]);
  assert.deepEqual(await found("contoh", [one]), ["Contoh Dua|6281••••444|MR-2|true", "Contoh Lepas|0814••••666|MR-3|true", "Contoh Satu|0812-1111-2222|MR-1|false"]);
  assert.deepEqual((await searchPatients("contoh", [])).map((p) => p.other), [true, true, true]);
  assert.deepEqual(await found("c", null), []);
});

test("a masked number is found by the whole number only", async () => {
  const found = async (q: string, ids: string[] | null) => (await searchPatients(q, ids)).map((p) => p.name);
  assert.deepEqual(await found("1111", [one]), ["Contoh Satu"]);
  assert.deepEqual(await found("3333", [one]), []);
  assert.deepEqual(await found("3333", null), ["Contoh Dua"]);
  assert.deepEqual(await found("0813 3333 4444", [one]), ["Contoh Dua"]);
  assert.deepEqual(await found("0813 3333 444", [one]), []);
});

test("masking keeps too little to call someone", () => {
  assert.equal(maskPhone("0812-3456-7890"), "0812••••890");
  assert.equal(maskPhone("12345678"), "••••");
  assert.equal(maskPhone("-"), null);
  assert.equal(maskPhone(null), null);
});

test("a session belongs to one password", async () => {
  const { sessionStamp } = await import("./session-stamp");
  assert.equal(sessionStamp("hash-1"), sessionStamp("hash-1"));
  assert.notEqual(sessionStamp("hash-1"), sessionStamp("hash-2"));
  assert.ok(!sessionStamp("hash-1").includes("hash-1"));
});

test("the log names a database error without the values", async (t) => {
  const { db, schema } = await import("@/db");
  const log = t.mock.method(console, "error", () => {});
  const err = await db.insert(schema.patients).values({ id: one, name: "Nama Rahasia", phone: "0899-9999-9999", createdAt: sqlBad() }).then(() => null, (e: unknown) => e);
  assert.ok(err);
  assert.match(String(err), /Nama Rahasia/);
  logError("test", err);
  assert.doesNotMatch(JSON.stringify(log.mock.calls.map((c) => c.arguments)), /Rahasia|0899/);
});

/** A date PostgreSQL refuses, so that the insert fails. */
const sqlBad = () => ({ toISOString: () => "bukan tanggal" }) as unknown as Date;

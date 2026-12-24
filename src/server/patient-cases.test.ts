/**
 * Which earlier cases "Log a complaint" warns about, on an in-memory PGlite database.
 * Run: npm test
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { mrKey, nameKey, phoneKey } from "@/lib/patient-match";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;

let find: typeof import("./patient-cases").findPatientCases;
const ids: Record<string, string> = {};
const got = async (q: Parameters<typeof find>[0]) => (await find(q)).map((r) => `${r.code}:${r.status}:${r.reason}`);

before(async () => {
  const { db, schema } = await import("@/db");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db, { migrationsFolder: "drizzle" });
  const { findPatientCases, UNIDENTIFIED_NAME, INTAKE_NAME } = await import("./patient-cases");
  find = findPatientCases;
  const [role] = await db.insert(schema.roles).values({ key: "t", name: "T", scope: "all", permissions: {} }).returning();
  const [u] = await db.insert(schema.users).values({ name: "T", email: "t@test", passwordHash: "x", roleId: role.id, team: "branch" }).returning();
  const [b] = await db.insert(schema.branches).values({ code: "TST", name: "Tes" }).returning();
  let day = 0;
  const add = async (key: string, p: { name: string; phone?: string; mrNumber?: string; unidentified?: boolean }, cases: ("open" | "closed")[]) => {
    const [row] = await db.insert(schema.patients).values(p).returning();
    ids[key] = row.id;
    for (const [i, status] of cases.entries()) {
      const createdAt = new Date(Date.UTC(2026, 0, ++day));
      await db.insert(schema.complaints).values({
        code: `${key}${i + 1}`, summary: "x", source: "ots", category: "clinical", severity: "mild", priority: "medium",
        patientId: row.id, branchId: b.id, createdById: u.id, createdAt, resolveDueAt: createdAt, status, stage: status === "closed" ? 3 : 0, closedAt: status === "closed" ? createdAt : null,
      });
    }
  };
  await add("A", { name: "Ibu Rina Contoh", phone: "0812-0000-1111", mrNumber: "00-11-22" }, ["closed", "open", "closed"]);
  await add("B", { name: "Rina Contoh" }, ["closed"]);
  await add("C", { name: "Rina  contoh", mrNumber: "99-88-77" }, ["closed"]);
  await add("D", { name: "Anak Contoh", phone: "+62 812 0000 1111" }, ["open"]);
  await add("E", { name: "Tanpa Kasus", phone: "0813-2222-3333" }, []);
  await add("F", { name: UNIDENTIFIED_NAME, unidentified: true }, ["open"]);
  await add("G", { name: INTAKE_NAME, unidentified: true }, ["open"]);
  await add("H", { name: "Budi Coba", phone: "-", mrNumber: "-" }, ["closed"]);
});

test("a chosen patient: closed cases count too, open ones come first", async () => {
  assert.deepEqual(await got({ id: ids.A }), ["D1:open:phone", "A2:open:patient", "B1:closed:name", "A3:closed:patient", "A1:closed:patient"]);
  assert.deepEqual(await got({ id: ids.H }), ["H1:closed:patient"]);
});

test("the same person registered again without a case finds the first record", async () => {
  assert.deepEqual(await got({ name: "rina contoh", phone: "", mrNumber: "" }), ["A2:open:name", "C1:closed:name", "B1:closed:name", "A3:closed:name", "A1:closed:name"]);
  assert.deepEqual(await got({ name: "Nama Lain", phone: "62812 0000 1111" }), ["D1:open:phone", "A2:open:phone", "A3:closed:phone", "A1:closed:phone"]);
  assert.deepEqual(await got({ name: "", mrNumber: "001122" }), ["A2:open:mr", "A3:closed:mr", "A1:closed:mr"]);
});

test("an equal name with another MR number is another person", async () => {
  assert.deepEqual(await got({ name: "Rina Contoh", mrNumber: "55-55-55" }), ["B1:closed:name"]);
  assert.deepEqual(await got({ id: ids.C }), ["C1:closed:patient", "B1:closed:name"]);
});

test("nothing to go on finds nothing", async () => {
  assert.deepEqual(await got({ id: ids.E }), []);
  assert.deepEqual(await got({ name: "", phone: "-", mrNumber: "-" }), []);
  assert.deepEqual(await got({ name: "Rina" }), []);
  assert.deepEqual(await got({ id: "00000000-0000-4000-8000-000000000009" }), []);
});

test("the names given to unidentified patients do not tie them together", async () => {
  assert.deepEqual(await got({ name: "Pasien belum teridentifikasi" }), []);
  assert.deepEqual(await got({ id: ids.F }), ["F1:open:patient"]);
  assert.deepEqual(await got({ id: ids.G }), ["G1:open:patient"]);
});

test("keys ignore how a number or name was typed", () => {
  for (const p of ["0812-3456-7890", "+62 812 3456 7890", "6281234567890", "+62 0812 3456 7890"]) assert.equal(phoneKey(p), "81234567890");
  assert.equal(phoneKey("08123"), "");
  assert.equal(mrKey("00-38-11920"), "003811920");
  assert.equal(mrKey("0000"), "");
  assert.equal(nameKey("Bpk. Andi  Contoh"), "andi contoh");
  assert.equal(nameKey("Anita"), "anita");
});

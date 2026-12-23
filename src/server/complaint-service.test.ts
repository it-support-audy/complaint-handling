/**
 * Who joins a new case automatically (autoJoinUserIds), on an in-memory PGlite database.
 * Run: npm test
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;

let autoJoinUserIds: typeof import("./complaint-service").autoJoinUserIds;
const ids: Record<string, string> = {};

before(async () => {
  const { db, schema } = await import("@/db");
  ({ autoJoinUserIds } = await import("./complaint-service"));
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db, { migrationsFolder: "drizzle" });
  const [cipete, kemang] = await db.insert(schema.branches).values([{ code: "CPT", name: "Cipete" }, { code: "KMG", name: "Kemang" }]).returning();
  ids.cipete = cipete.id;
  ids.kemang = kemang.id;
  const [patrel, head, asman, spvp] = await db
    .insert(schema.roles)
    .values([
      { key: "patrel", name: "Patrel", scope: "all", autoJoin: true, permissions: { case: "V" } },
      { key: "head", name: "Head of Patrel", scope: "all", autoJoin: true, permissions: { case: "V" } },
      { key: "asman", name: "Asisten Manajer", scope: "all", autoJoin: true, permissions: { case: "V" } },
      { key: "spvp", name: "SPV Patrel", scope: "all", autoJoin: true, permissions: { case: "V" } },
    ])
    .returning();
  const users = await db
    .insert(schema.users)
    .values([
      { name: "Akmal", email: "akmal@test", passwordHash: "x", roleId: patrel.id, team: "patrel" },
      { name: "Tanpa cabang", email: "kosong@test", passwordHash: "x", roleId: patrel.id, team: "patrel" },
      { name: "Head", email: "head@test", passwordHash: "x", roleId: head.id, team: "patrel" },
      { name: "Asman", email: "asman@test", passwordHash: "x", roleId: asman.id, team: "branch" },
      { name: "SPV", email: "spv@test", passwordHash: "x", roleId: spvp.id, team: "patrel" },
    ])
    .returning();
  [ids.akmal, ids.none, ids.head, ids.asman, ids.spv] = users.map((u) => u.id);
  await db.insert(schema.userBranches).values({ userId: ids.akmal, branchId: ids.cipete });
});

after(() => {
  // PGlite keeps the event loop alive otherwise.
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

const URGENT = { severity: "hard", priority: "low" } as const;

test("role Patrel joins only the branches assigned to the user; other auto-join roles keep their scope", async () => {
  const cipete = await autoJoinUserIds(ids.cipete, URGENT);
  assert.ok(cipete.includes(ids.akmal), "Akmal holds Cipete");
  assert.ok(!cipete.includes(ids.none), "a Patrel without branches joins nothing");
  assert.ok(cipete.includes(ids.spv), "SPV Patrel (scope all) joins every branch");
  const kemang = await autoJoinUserIds(ids.kemang, URGENT);
  assert.ok(!kemang.includes(ids.akmal), "Akmal does not hold Kemang");
  assert.ok(kemang.includes(ids.spv));
});

test("Head of Patrel and Asisten Manajer join only Hard/Special or Critical/High cases", async () => {
  const has = async (severity: "mild" | "hard" | "special", priority: "critical" | "high" | "medium" | "low") => {
    const got = await autoJoinUserIds(ids.kemang, { severity, priority });
    assert.equal(got.includes(ids.head), got.includes(ids.asman), "both roles follow the same rule");
    return got.includes(ids.head);
  };
  assert.equal(await has("hard", "low"), true);
  assert.equal(await has("special", "medium"), true);
  assert.equal(await has("mild", "critical"), true);
  assert.equal(await has("mild", "high"), true);
  assert.equal(await has("mild", "medium"), false);
  assert.equal(await has("mild", "low"), false);
  assert.ok((await autoJoinUserIds(ids.kemang, { severity: "mild", priority: "low" })).includes(ids.spv), "other roles are unaffected");
});

test("a case renumbered by hand does not stop new cases, and does not count for the next number", async () => {
  const { db, schema } = await import("@/db");
  const { createComplaintRecord } = await import("./complaint-service");
  const { eq } = await import("drizzle-orm");
  const create = () =>
    createComplaintRecord({
      source: "pr",
      category: "ops",
      severity: "mild",
      priority: "low",
      summary: "Janji temu mundur",
      chronology: null,
      chronologyText: "",
      branchId: ids.cipete,
      treatmentDate: null,
      patient: { name: "Pasien Uji", phone: null, mrNumber: null },
      extraMemberIds: [],
      createdById: ids.akmal,
    });
  const first = await create();
  const next = (n: number) => first.code.slice(0, 7) + String(n).padStart(4, "0");
  assert.equal(first.code, next(1));
  for (const [i, odd] of ["TEST", "0007-A", "20261223001"].entries()) {
    const { id } = await create();
    await db.update(schema.complaints).set({ code: first.code.slice(0, 7) + odd }).where(eq(schema.complaints.id, id));
    assert.equal((await create()).code, next(2 + i));
  }
});

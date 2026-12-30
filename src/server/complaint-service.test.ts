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

test("the branch's assigned SPV and Area Manager always join its cases, active ones only", async () => {
  const { db, schema } = await import("@/db");
  const { eq } = await import("drizzle-orm");
  const [spvRole, amRole] = await db
    .insert(schema.roles)
    .values([
      { key: "spv", name: "SPV", scope: "branch", autoJoin: false, permissions: { case: "V" } },
      { key: "am", name: "Area Manager", scope: "area", autoJoin: false, permissions: { case: "V" } },
    ])
    .returning();
  const [spvU, amU, oldSpv] = await db
    .insert(schema.users)
    .values([
      { name: "SPV Cabang", email: "spvc@test", passwordHash: "x", roleId: spvRole.id, team: "branch" },
      { name: "Area Mgr", email: "am@test", passwordHash: "x", roleId: amRole.id, team: "branch" },
      { name: "SPV Nonaktif", email: "spvold@test", passwordHash: "x", roleId: spvRole.id, team: "branch", active: false },
    ])
    .returning();
  await db.update(schema.branches).set({ spvUserId: spvU.id, amUserId: amU.id }).where(eq(schema.branches.id, ids.kemang));
  const mild = await autoJoinUserIds(ids.kemang, { severity: "mild", priority: "low" });
  assert.ok(mild.includes(spvU.id), "assigned SPV joins even a mild case");
  assert.ok(mild.includes(amU.id), "assigned Area Manager joins even a mild case");
  const other = await autoJoinUserIds(ids.cipete, URGENT);
  assert.ok(!other.includes(spvU.id) && !other.includes(amU.id), "they join only their own branch");
  await db.update(schema.branches).set({ spvUserId: oldSpv.id }).where(eq(schema.branches.id, ids.kemang));
  assert.ok(!(await autoJoinUserIds(ids.kemang, URGENT)).includes(oldSpv.id), "an inactive assigned SPV does not join");
  // Leave Kemang as it was so the later tests are unaffected.
  await db.update(schema.branches).set({ spvUserId: null, amUserId: null }).where(eq(schema.branches.id, ids.kemang));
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

test("deleting a complaint removes all of it, keeps a patient with other cases, and retires its number", async () => {
  const { db, schema } = await import("@/db");
  const { createComplaintRecord, deleteComplaintRecord } = await import("./complaint-service");
  const { eq } = await import("drizzle-orm");
  const create = (patient: { id: string } | { name: string; phone: null; mrNumber: null }) =>
    createComplaintRecord({ source: "gr", category: "ops", severity: "mild", priority: "low", summary: "Dihapus", chronology: null, chronologyText: "", branchId: ids.kemang, treatmentDate: null, patient, extraMemberIds: [ids.akmal], createdById: ids.spv });
  const patientOf = async (id: string) => (await db.select().from(schema.complaints).where(eq(schema.complaints.id, id)))[0].patientId;
  const patientExists = async (id: string) => (await db.select().from(schema.patients).where(eq(schema.patients.id, id))).length === 1;

  const a = await create({ name: "Dua kasus", phone: null, mrNumber: null });
  const patientId = await patientOf(a.id);
  const b = await create({ id: patientId });
  const [post] = await db.insert(schema.complaintPosts).values({ complaintId: b.id, authorId: ids.spv, body: "x" }).returning();
  await db.insert(schema.complaintPosts).values({ complaintId: b.id, authorId: ids.akmal, body: "y", replyToId: post.id });
  await db.insert(schema.attachments).values({ complaintId: b.id, postId: post.id, name: "a.png", mime: "image/png", size: 1, data: Buffer.from("x"), uploadedById: ids.spv });
  const [review] = await db.insert(schema.googleReviews).values({ branchId: ids.kemang, author: "R", rating: 1, reviewedAt: new Date(), complaintId: b.id }).returning();

  await deleteComplaintRecord(b.id, ids.spv);
  for (const table of [schema.complaintMembers, schema.complaintPosts, schema.stageLog, schema.notifications, schema.attachments]) {
    assert.equal((await db.select().from(table).where(eq(table.complaintId, b.id))).length, 0);
  }
  assert.equal(await patientExists(patientId), true, "the patient still has case A");
  const [kept] = await db.select().from(schema.googleReviews).where(eq(schema.googleReviews.id, review.id));
  assert.equal(kept.complaintId, null, "the review stays and can be raised again");
  const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, b.code));
  assert.equal(log.action, "delete");
  assert.equal(log.userId, ids.spv);

  await deleteComplaintRecord(a.id, ids.spv);
  assert.equal(await patientExists(patientId), false, "no case left");
  const c = await create({ name: "Baru", phone: null, mrNumber: null });
  assert.equal(Number(c.code.slice(7)), Number(b.code.slice(7)) + 1, "the number of a deleted case is not used again");
});

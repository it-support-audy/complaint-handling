/**
 * Tests for POST /api/tickets/intake (src/server/intake.ts), on an in-memory PGlite database.
 * Run: npm test
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
process.env.AUDY_INTAKE_API_KEY = "old-key-123, test-key-456";
delete process.env.AUDY_INTAKE_FALLBACK_BRANCH;

type Mod = typeof import("./intake");
let handleIntake: Mod["handleIntake"];
let dbMod: typeof import("@/db");
let eq: typeof import("drizzle-orm").eq;

const KEY = "test-key-456";

function body(over: Record<string, unknown> = {}) {
  return {
    reference: randomUUID(),
    category: "Waktu tunggu",
    summary: "Pasien mengeluhkan waktu tunggu hampir satu jam.",
    quote: "antrenya lama sekali",
    clinic_code: "pilot",
    occurred_at: "2027-01-05T10:45:00.000Z",
    source: "audy-ai-medical",
    ...over,
  };
}

function req(payload: unknown, headers: Record<string, string | null> = {}) {
  const h: Record<string, string> = { "content-type": "application/json" };
  const all: Record<string, string | null> = { authorization: `Bearer ${KEY}`, "idempotency-key": `complaint-${randomUUID()}`, ...headers };
  for (const [k, v] of Object.entries(all)) if (v !== null) h[k] = v;
  return new Request("http://localhost/api/tickets/intake", {
    method: "POST",
    headers: h,
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

async function countComplaints() {
  const { db, schema } = dbMod;
  return (await db.select({ id: schema.complaints.id }).from(schema.complaints)).length;
}

before(async () => {
  dbMod = await import("@/db");
  ({ eq } = await import("drizzle-orm"));
  ({ handleIntake } = await import("./intake"));
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { db, schema } = dbMod;
  await migrate(db, { migrationsFolder: "drizzle" });
  const [area] = await db.insert(schema.areas).values({ name: "Jakarta" }).returning();
  const [role] = await db
    .insert(schema.roles)
    .values({ key: "patrel_head", name: "Head of Patrel", scope: "all", autoJoin: true, permissions: { case: "V" } })
    .returning();
  const [patrel] = await db
    .insert(schema.users)
    .values({ name: "Annisa", email: "annisa@test", passwordHash: "x", roleId: role.id, team: "patrel" })
    .returning();
  await db.insert(schema.branches).values([
    { code: "PILOT", name: "Klinik Pilot", areaId: area.id, picUserId: patrel.id },
    { code: "HQ", name: "Kantor Pusat", areaId: area.id },
  ]);
});

after(async () => {
  // PGlite keeps the event loop alive otherwise.
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

describe("POST /api/tickets/intake", () => {
  test("creates a ticket in the existing flow and returns 201 with ticket_no", async () => {
    const { db, schema } = dbMod;
    const b = body();
    const created: string[] = [];
    const res = await handleIntake(req(b), { onCreated: (c) => created.push(c.code) });
    assert.equal(res.status, 201);
    const { ticket_no } = (await res.json()) as { ticket_no: string };
    assert.match(ticket_no, /^CMP-\d{2}-\d{4}$/);
    assert.deepEqual(created, [ticket_no]);

    const c = await db.query.complaints.findFirst({
      where: eq(schema.complaints.code, ticket_no),
      with: { branch: true, patient: true, createdBy: true, members: true, stageLog: true },
    });
    assert.ok(c);
    assert.equal(c.source, "audy");
    assert.equal(c.category, "ops");
    assert.equal(c.status, "open");
    assert.equal(c.stage, 0);
    assert.equal(c.branch.code, "PILOT", "clinic_code is matched case-insensitively");
    assert.equal(c.treatmentDate, "2027-01-05");
    assert.equal(c.patient.unidentified, true);
    assert.equal(c.patient.mrNumber, null);
    assert.equal(c.createdBy.name, "Audy AI Medical");
    assert.equal(c.createdBy.active, false, "the integration user cannot sign in");
    assert.ok(c.ownerId, "branch PIC becomes the owner");
    assert.ok(c.members.length >= 1);
    assert.equal(c.stageLog.length, 1);
    assert.match(c.chronologyText, new RegExp(b.reference));
    assert.match(c.chronologyText, /Kategori Audy: Waktu tunggu/);
    assert.match(c.chronologyText, /antrenya lama sekali/);

    const [ir] = await db.select().from(schema.intakeRequests).where(eq(schema.intakeRequests.ticketNo, ticket_no));
    assert.equal(ir.reference, b.reference);
    assert.equal(ir.system, "audy-ai-medical");
    assert.equal(ir.complaintId, c.id);
  });

  test("maps clinical categories and accepts quote: null", async () => {
    const res = await handleIntake(req(body({ category: "Hasil perawatan", quote: null })));
    assert.equal(res.status, 201);
    const { ticket_no } = (await res.json()) as { ticket_no: string };
    const { db, schema } = dbMod;
    const [c] = await db.select().from(schema.complaints).where(eq(schema.complaints.code, ticket_no));
    assert.equal(c.category, "clinical");
    assert.doesNotMatch(c.chronologyText, /Kutipan pasien/);
  });

  test("same Idempotency-Key returns the same ticket and creates no duplicate", async () => {
    const key = `complaint-${randomUUID()}`;
    const b = body();
    const first = await handleIntake(req(b, { "idempotency-key": key }));
    assert.equal(first.status, 201);
    const { ticket_no } = (await first.json()) as { ticket_no: string };
    const n0 = await countComplaints();

    const again = await handleIntake(req(b, { "idempotency-key": key }));
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ticket_no });
    assert.equal(await countComplaints(), n0);
  });

  test("concurrent requests with the same key make one ticket", async () => {
    const key = `complaint-${randomUUID()}`;
    const b = body();
    const n0 = await countComplaints();
    const results = await Promise.all([handleIntake(req(b, { "idempotency-key": key })), handleIntake(req(b, { "idempotency-key": key }))]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 201]);
    const nos = await Promise.all(results.map(async (r) => ((await r.json()) as { ticket_no: string }).ticket_no));
    assert.equal(nos[0], nos[1]);
    assert.equal(await countComplaints(), n0 + 1);
  });

  test("wrong or missing API key returns 401 and creates nothing", async () => {
    const n0 = await countComplaints();
    for (const authorization of ["Bearer wrong-key", "Bearer test-key-45", `Basic ${KEY}`, null]) {
      const res = await handleIntake(req(body(), { authorization }));
      assert.equal(res.status, 401, String(authorization));
      assert.ok(((await res.json()) as { error: string }).error);
    }
    assert.equal(await countComplaints(), n0);
  });

  test("an older key from the comma-separated list still works (key rotation)", async () => {
    const res = await handleIntake(req(body(), { authorization: "Bearer old-key-123" }));
    assert.equal(res.status, 201);
  });

  test("invalid body returns 422 and creates nothing", async () => {
    const n0 = await countComplaints();
    const bad = [
      body({ category: "Antrean" }),
      body({ reference: "bukan-uuid" }),
      body({ summary: "" }),
      body({ summary: "x".repeat(2001) }),
      body({ quote: "x".repeat(501) }),
      body({ occurred_at: "kemarin" }),
      body({ source: "lain" }),
      body({ clinic_code: undefined }),
      body({ clinic_code: "TIDAK-ADA" }),
    ];
    for (const b of bad) {
      const res = await handleIntake(req(b));
      assert.equal(res.status, 422, JSON.stringify(b).slice(0, 120));
      assert.ok(((await res.json()) as { error: string }).error);
    }
    assert.equal(await countComplaints(), n0);
  });

  test("malformed JSON or missing Idempotency-Key returns 400", async () => {
    const n0 = await countComplaints();
    assert.equal((await handleIntake(req("{not json"))).status, 400);
    assert.equal((await handleIntake(req(body(), { "idempotency-key": null }))).status, 400);
    assert.equal((await handleIntake(req(body(), { "idempotency-key": "ada spasi" }))).status, 400);
    assert.equal((await handleIntake(req(JSON.stringify({ ...body(), summary: "x".repeat(20_000) })))).status, 400);
    assert.equal(await countComplaints(), n0);
  });

  test("unknown clinic_code goes to AUDY_INTAKE_FALLBACK_BRANCH when set", async () => {
    process.env.AUDY_INTAKE_FALLBACK_BRANCH = "HQ";
    try {
      const res = await handleIntake(req(body({ clinic_code: "BARU" })));
      assert.equal(res.status, 201);
      const { ticket_no } = (await res.json()) as { ticket_no: string };
      const { db, schema } = dbMod;
      const c = await db.query.complaints.findFirst({ where: eq(schema.complaints.code, ticket_no), with: { branch: true } });
      assert.equal(c?.branch.code, "HQ");
      assert.match(c!.chronologyText, /Kode cabang Audy "BARU" tidak ditemukan/);
    } finally {
      delete process.env.AUDY_INTAKE_FALLBACK_BRANCH;
    }
  });

  test("without AUDY_INTAKE_API_KEY the endpoint is off (503)", async () => {
    const saved = process.env.AUDY_INTAKE_API_KEY;
    delete process.env.AUDY_INTAKE_API_KEY;
    try {
      assert.equal((await handleIntake(req(body()))).status, 503);
    } finally {
      process.env.AUDY_INTAKE_API_KEY = saved;
    }
  });
});

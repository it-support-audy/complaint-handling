/**
 * Tests for the files in Google Drive (src/server/drive.ts): in-memory PGlite, fake Google.
 * Run: npm test
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
process.env.AUTH_SECRET = "test-secret";

let m: typeof import("./drive");
let integ: typeof import("./integrations");
let dbMod: typeof import("@/db");
let orm: typeof import("drizzle-orm");
let userId = "";
let caseId = "";

type File = { id: string; name: string; parents?: string[]; owner: string; data?: Buffer; trashed?: boolean };
const google = {
  files: new Map<string, File>(),
  fail: null as null | ((method: string, url: URL, name: string) => Response | Promise<Response | null> | null),
  tokens: 0,
  n: 0,
};
const err = (status: number, message: string, reason = "") => Response.json({ error: { code: status, message, errors: [{ reason }] } }, { status });

/** The access token is "<account>#<n>": files belong to the account that made them. */
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: `${(init!.body as URLSearchParams).get("refresh_token")}#${++google.tokens}` });
  const owner = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "").split("#")[0];
  if (url.pathname.startsWith("/upload/")) {
    const raw = init!.body as Buffer;
    const text = raw.toString("latin1");
    const meta = JSON.parse(raw.toString("utf8").match(/\r\n\r\n(\{.*?\})\r\n--/)![1]) as { name: string; parents: string[] };
    const failed = await google.fail?.(method, url, meta.name);
    if (failed) return failed;
    if (!google.files.has(meta.parents[0])) return err(404, "File not found: .");
    const start = text.indexOf("\r\n\r\n", text.indexOf("\r\n--", 10)) + 4;
    const data = raw.subarray(start, text.lastIndexOf("\r\n--"));
    const id = `f${++google.n}`;
    google.files.set(id, { id, ...meta, owner, data });
    return Response.json({ id, md5Checksum: createHash("md5").update(data).digest("hex") });
  }
  const failed = await google.fail?.(method, url, "");
  if (failed) return failed;
  if (method === "POST") {
    const id = `dir${++google.n}`;
    google.files.set(id, { id, owner, ...(JSON.parse(String(init!.body)) as { name: string }) });
    return Response.json({ id });
  }
  const f = google.files.get(url.pathname.split("/").pop()!);
  if (!f || f.owner !== owner) return err(404, "File not found", "notFound");
  if (method === "DELETE") return google.files.delete(f.id), new Response(null, { status: 204 });
  if (method === "PATCH") Object.assign(f, JSON.parse(String(init!.body)));
  return url.searchParams.get("alt") === "media" ? new Response(new Uint8Array(f.data!)) : Response.json({ id: f.id, trashed: f.trashed ?? false });
}) as typeof fetch;

const connect = (account = "a") => m.connectDrive(account, `${account}@audy.test`);
const add = async (name: string, over: Partial<typeof dbMod.schema.attachments.$inferInsert> = {}) => {
  const data = Buffer.from(`isi ${name} \r\n\u0000é`);
  const [row] = await dbMod.db.insert(dbMod.schema.attachments).values({ complaintId: caseId, name, mime: "image/png", size: data.length, data, uploadedById: userId, ...over }).returning();
  return row;
};
const row = async (id: string) => (await dbMod.db.select().from(dbMod.schema.attachments).where(orm.eq(dbMod.schema.attachments.id, id)))[0];
const stored = () => [...google.files.values()].filter((f) => f.data).map((f) => f.name);

before(async () => {
  dbMod = await import("@/db");
  orm = await import("drizzle-orm");
  m = await import("./drive");
  integ = await import("./integrations");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { db, schema } = dbMod;
  await migrate(db, { migrationsFolder: "drizzle" });
  const [role] = await db.insert(schema.roles).values({ key: "r", name: "R", scope: "all", permissions: {} }).returning();
  [{ id: userId }] = await db.insert(schema.users).values({ name: "U", email: "u@drive.test", passwordHash: "x", roleId: role.id }).returning();
});

beforeEach(async () => {
  const { db, schema } = dbMod;
  await db.delete(schema.attachments);
  await db.delete(schema.auditLog);
  Object.assign(google, { files: new Map(), fail: null });
  const { seal } = await import("./secret-box");
  await integ.saveIntegrations({ gbp: { clientId: "x.apps.googleusercontent.com", clientSecret: seal("s"), secretHint: "" } });
  const [b] = await db.insert(schema.branches).values({ code: `B${Math.random()}`, name: "Cabang" }).returning();
  const { createComplaintRecord } = await import("./complaint-service");
  ({ id: caseId } = await createComplaintRecord({ source: "pr", category: "ops", severity: "mild", priority: "low", summary: "Uji", chronology: null, chronologyText: "", branchId: b.id, treatmentDate: null, patient: { name: "P", phone: null, mrNumber: null }, extraMemberIds: [], createdById: userId }));
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

test("without a connection files stay in the database", async () => {
  const f = await add("a.png");
  assert.equal(await m.moveFiles(), null);
  assert.ok((await row(f.id)).data);
});

test("a file of a case moves to Drive unchanged and can be read again; older and unlinked ones stay", async () => {
  const old = await add("lama.png", { createdAt: new Date(Date.now() - 60_000) });
  assert.equal((await connect()).ok, true);
  const f = await add("foto \"gigi\" 😀.png");
  const loose = await add("lepas.png", { complaintId: null });
  assert.deepEqual(await m.moveFiles(), { moved: 1, left: 0, error: null });
  const r = await row(f.id);
  assert.equal(r.data, null);
  assert.match(google.files.get(r.driveId!)!.name, /^CMP-\d\d-\d{4} - foto "gigi" 😀\.png$/);
  assert.deepEqual(Buffer.from(await new Response(await m.openFromDrive(r.driveId!)).arrayBuffer()), Buffer.from(f.data!));
  assert.deepEqual(await m.driveFiles(), { moved: 1, waiting: 1, waitingBytes: old.size });
  assert.deepEqual(await m.moveFiles({ all: true }), { moved: 1, left: 0, error: null });
  assert.ok((await row(loose.id)).data, "not part of a case yet");
});

test("a damaged copy is thrown away and the original kept", async () => {
  await connect();
  const f = await add("a.png");
  google.fail = (method, url) => {
    if (method !== "POST" || !url.pathname.startsWith("/upload/")) return null;
    google.files.set("bad", { id: "bad", name: "bad", owner: "a", data: Buffer.from("rusak") });
    return Response.json({ id: "bad", md5Checksum: "0" });
  };
  const r = await m.moveFiles();
  assert.deepEqual([r?.moved, r?.left, r?.error?.code, stored()], [0, 1, "http", []]);
  assert.ok((await row(f.id)).data);
});

test("a full Drive keeps the files here, says so, and they move once there is room", async () => {
  await connect();
  await add("a.png");
  google.fail = (method, url) => (url.pathname.startsWith("/upload/") ? err(403, "The user's Drive storage quota has been exceeded.", "storageQuotaExceeded") : null);
  assert.equal((await m.moveFiles())?.error?.code, "driveFull");
  assert.equal((await integ.getIntegrations()).drive?.test?.code, "driveFull");
  google.fail = null;
  assert.equal((await m.moveFiles())?.moved, 1);
  assert.equal((await integ.getIntegrations()).drive?.test?.ok, true);
});

test("one refused file does not hold up the others", async () => {
  await connect();
  await add("a.png");
  await add("b.png");
  google.fail = (method, url, name) => (name.endsWith("a.png") ? err(400, "Bad Request") : null);
  const r = await m.moveFiles();
  assert.deepEqual([r?.moved, r?.left, stored().length], [1, 1, 1]);
});

test("a case deleted while its file is on the way leaves no copy behind", async () => {
  await connect();
  await add("a.png");
  google.fail = async (method, url) => {
    if (url.pathname.startsWith("/upload/")) await dbMod.db.delete(dbMod.schema.complaints).where(orm.eq(dbMod.schema.complaints.id, caseId));
    return null;
  };
  assert.deepEqual([(await m.moveFiles())?.moved, stored()], [0, []]);
});

test("another account is refused while files are in the first one; the working one stays connected", async () => {
  await connect("a");
  await add("a.png");
  await m.moveFiles();
  assert.equal((await connect("b")).code, "driveAccount");
  assert.equal((await integ.getIntegrations()).drive?.email, "a@audy.test");
  const before = (await integ.getIntegrations()).drive;
  // Disconnected and connected again: same folder, and what waited meanwhile counts as new.
  await integ.saveIntegrations({ ...(await integ.getIntegrations()), drive: { email: before?.email, folderId: before?.folderId } });
  assert.equal((await connect("b")).code, "driveAccount");
  assert.equal((await connect("a")).ok, true);
  assert.equal((await integ.getIntegrations()).drive?.folderId, before?.folderId);
});

test("a folder in the bin is taken out; a folder deleted for good is made again", async () => {
  await connect();
  const folder = async () => (await integ.getIntegrations()).drive!.folderId!;
  const first = await folder();
  google.files.get(first)!.trashed = true;
  assert.equal((await m.checkDrive())?.ok, true);
  assert.equal(google.files.get(first)!.trashed, false);
  google.files.delete(first);
  const f = await add("a.png");
  assert.deepEqual(await m.moveFiles(), { moved: 1, left: 0, error: null });
  assert.notEqual(await folder(), first);
  assert.deepEqual(google.files.get((await row(f.id)).driveId!)!.parents, [await folder()]);
});

test("a withdrawn access token is renewed once; a missing permission is explained", async () => {
  await connect();
  const f = await add("a.png");
  let refused = false;
  google.fail = () => (refused ? null : ((refused = true), err(401, "Invalid Credentials")));
  assert.equal((await m.moveFiles())?.moved, 1);
  refused = false;
  assert.ok(await m.openFromDrive((await row(f.id)).driveId!));
  google.fail = () => err(403, "Request had insufficient authentication scopes.");
  assert.equal((await m.checkDrive())?.code, "driveScope");
  google.fail = () => err(403, "Google Drive API has not been used in project 1 before or it is disabled.", "accessNotConfigured");
  assert.equal((await m.checkDrive())?.code, "apiDisabled");
  assert.equal(await m.openFromDrive("f1"), null);
});

test("deleting a case deletes its files in Drive; what stays behind is logged", async () => {
  const { deleteComplaintRecord } = await import("./complaint-service");
  await connect();
  await add("a.png");
  await add("b.png");
  await m.moveFiles();
  const ids = await deleteComplaintRecord(caseId, userId);
  assert.equal(ids.length, 2);
  google.fail = (method, url) => (method === "DELETE" && url.pathname.endsWith(ids[1]) ? err(500, "Backend Error") : null);
  await m.removeFromDrive([...ids, "sudah-tidak-ada"], "CMP-X", userId);
  assert.equal(stored().length, 1);
  const logs = (await dbMod.db.select().from(dbMod.schema.auditLog)).filter((l) => l.action === "drive_delete_failed");
  assert.deepEqual(logs.map((l) => l.detail), [{ driveIds: [ids[1]] }]);
});

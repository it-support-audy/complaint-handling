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

type File = { id: string; name: string; mimeType?: string; parents?: string[]; owner: string; data?: Buffer; trashed?: boolean; drive?: string; appProperties?: Record<string, string> };
type Role = "organizer" | "fileOrganizer" | "writer" | "reader";
const google = {
  files: new Map<string, File>(),
  fail: null as null | ((method: string, url: URL, name: string) => Response | Promise<Response | null> | null),
  /** Who is in the shared drive, and as what. */
  members: {} as Record<string, Role>,
  sessions: new Map<string, { meta: { name: string; parents: string[]; mimeType?: string; appProperties?: Record<string, string> }; owner: string; drive?: string; buf: Buffer; fields?: string | null }>(),
  tokens: 0,
  n: 0,
};
const err = (status: number, message: string, reason = "") => Response.json({ error: { code: status, message, errors: [{ reason }] } }, { status });

/** The access token is "<account>#<n>": files belong to the account that made them, or to the shared drive (`drive`) they are in. */
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: `${(init!.body as URLSearchParams).get("refresh_token")}#${++google.tokens}` });
  const owner = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "").split("#")[0];
  const all = url.searchParams.get("supportsAllDrives") === "true";
  const role = (f: File): Role | undefined => (f.drive ? (all ? google.members[owner] : undefined) : f.owner === owner ? "organizer" : undefined);
  const may = (f: File, ...roles: Role[]) => roles.includes(role(f)!);
  const noParent = () => err(403, "Insufficient permissions for the specified parent.", "insufficientParentPermissions");
  if (url.pathname.endsWith("/about")) return Response.json({ user: { emailAddress: `${owner}@audy.test` } });
  if (url.pathname.startsWith("/upload/") && url.searchParams.get("uploadType") === "resumable" && method === "POST") {
    const meta = JSON.parse(String(init!.body)) as { name: string; parents: string[]; mimeType?: string; appProperties?: Record<string, string> };
    const failed = await google.fail?.(method, url, meta.name);
    if (failed) return failed;
    const into = google.files.get(meta.parents[0]);
    if (!into || !role(into)) return err(404, "File not found: .");
    if (may(into, "reader")) return noParent();
    const sid = `s${++google.n}`;
    google.sessions.set(sid, { meta, owner, drive: into.drive, buf: Buffer.alloc(0), fields: url.searchParams.get("fields") });
    return new Response(null, { status: 200, headers: { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${sid}` } });
  }
  if (url.pathname.startsWith("/upload/") && url.searchParams.has("upload_id") && method === "PUT") {
    const s = google.sessions.get(url.searchParams.get("upload_id")!);
    if (!s) return err(404, "no session");
    const cr = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String((init!.headers as Record<string, string>)["Content-Range"]))!;
    const [, , endS, totalS] = cr;
    s.buf = Buffer.concat([s.buf, Buffer.from(init!.body as Uint8Array)]);
    if (Number(endS) + 1 < Number(totalS)) return new Response(null, { status: 308, headers: { Range: `bytes=0-${endS}` } });
    const id = `f${++google.n}`;
    google.files.set(id, { id, name: s.meta.name, parents: s.meta.parents, mimeType: s.meta.mimeType, appProperties: s.meta.appProperties, owner: s.owner, data: s.buf, drive: s.drive });
    google.sessions.delete(url.searchParams.get("upload_id")!);
    // Google's final response carries only the fields that were requested (minimal otherwise).
    const whole: Record<string, unknown> = { id, size: String(s.buf.length), mimeType: s.meta.mimeType, md5Checksum: createHash("md5").update(s.buf).digest("hex"), appProperties: s.meta.appProperties };
    if (!s.fields) return Response.json({ kind: "drive#file", id, name: s.meta.name, mimeType: s.meta.mimeType });
    return Response.json(Object.fromEntries(s.fields.split(",").map((f) => [f.trim(), whole[f.trim()]])));
  }
  if (url.pathname.startsWith("/upload/")) {
    const raw = init!.body as Buffer;
    const text = raw.toString("latin1");
    const meta = JSON.parse(raw.toString("utf8").match(/\r\n\r\n(\{.*?\})\r\n--/)![1]) as { name: string; parents: string[] };
    const failed = await google.fail?.(method, url, meta.name);
    if (failed) return failed;
    const into = google.files.get(meta.parents[0]);
    if (!into || !role(into)) return err(404, "File not found: .");
    if (may(into, "reader")) return noParent();
    const start = text.indexOf("\r\n\r\n", text.indexOf("\r\n--", 10)) + 4;
    const data = raw.subarray(start, text.lastIndexOf("\r\n--"));
    const id = `f${++google.n}`;
    google.files.set(id, { id, ...meta, owner, data, drive: into.drive });
    return Response.json({ id, md5Checksum: createHash("md5").update(data).digest("hex") });
  }
  const failed = await google.fail?.(method, url, "");
  if (failed) return failed;
  if (method === "POST") {
    const id = `dir${++google.n}`;
    google.files.set(id, { id, owner, ...(JSON.parse(String(init!.body)) as { name: string }) });
    return Response.json({ id });
  }
  if (url.pathname.endsWith("/files")) {
    const parent = url.searchParams.get("q")!.match(/^'(.+)' in parents and trashed = false$/)![1];
    const hits = [...google.files.values()].filter((f) => f.parents?.[0] === parent && role(f) && !f.trashed && !google.files.get(parent)?.trashed && (!f.drive || url.searchParams.get("driveId") === f.drive));
    // Two at a time, to go through the pages as well.
    const from = Number(url.searchParams.get("pageToken") ?? 0);
    return Response.json({ files: hits.slice(from, from + 2).map((f) => ({ id: f.id })), nextPageToken: hits.length > from + 2 ? String(from + 2) : undefined });
  }
  const f = google.files.get(url.pathname.split("/").pop()!);
  if (!f || !role(f)) return err(404, "File not found", "notFound");
  const refused = () => err(403, "The user does not have sufficient permissions for this file.", "insufficientFilePermissions");
  if (method === "DELETE") return may(f, "organizer") ? (google.files.delete(f.id), new Response(null, { status: 204 })) : refused();
  if (method === "PATCH") {
    if (!may(f, "organizer", "fileOrganizer")) return refused();
    const to = google.files.get(url.searchParams.get("addParents") ?? "");
    if (url.searchParams.has("addParents") && (!to || !role(to))) return err(404, "File not found", "notFound");
    if (to && f.parents?.[0] !== url.searchParams.get("removeParents")) return err(400, "The parent to remove is not a parent");
    if (to) Object.assign(f, { parents: [to.id], drive: to.drive });
    Object.assign(f, JSON.parse(String(init!.body)));
  }
  if (url.searchParams.get("alt") === "media") {
    const data = new Uint8Array(f.data!);
    const rangeHeader = (init?.headers as Record<string, string> | undefined)?.Range;
    const mm = rangeHeader && /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (mm) {
      const start = Number(mm[1]);
      const end = mm[2] ? Number(mm[2]) : data.length - 1;
      const part = data.subarray(start, end + 1);
      return new Response(part, { status: 206, headers: { "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": String(part.length) } });
    }
    return new Response(data);
  }
  return Response.json({ id: f.id, name: f.name, mimeType: f.mimeType, trashed: f.trashed ?? false, driveId: f.drive, capabilities: { canAddChildren: !may(f, "reader") } });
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
  Object.assign(google, { files: new Map(), fail: null, members: { a: "organizer" } });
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
  assert.deepEqual(Buffer.from(await new Response((await m.openFromDrive(r.driveId!))!.stream).arrayBuffer()), Buffer.from(f.data!));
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

/* ---------------- Shared drive ---------------- */

const FOLDER = "application/vnd.google-apps.folder";
/** A folder someone made in a shared drive and picked on Google's screen. */
const sharedFolder = (id = "bersama") => (google.files.set(id, { id, name: "Lampiran komplain", mimeType: FOLDER, owner: "-", drive: "SD" }), id);
const drive = async () => (await integ.getIntegrations()).drive!;
const read = async (id: string) => Buffer.from(await new Response((await m.openFromDrive((await row(id)).driveId!))!.stream).arrayBuffer()).toString();

test("a picked folder in a shared drive takes the new files; earlier ones stay readable and come over with the same id", async () => {
  await connect();
  const first = (await drive()).folderId!;
  const old = await Promise.all(["a.png", "b.png", "c.png"].map((n) => add(n)));
  await m.moveFiles();
  const ids = await Promise.all(old.map(async (f) => (await row(f.id)).driveId));
  assert.equal((await m.connectSharedDrive("a", sharedFolder())).ok, true);
  const d = await drive();
  assert.deepEqual([d.folderId, d.folderName, d.sharedDriveId, d.email, d.old], ["bersama", "Lampiran komplain", "SD", "a@audy.test", [{ folderId: first }]]);
  assert.equal(stored().length, 3, "the test file is gone again");
  const f = await add("baru.png");
  assert.deepEqual(await m.moveFiles(), { moved: 1, left: 0, error: null });
  assert.equal(google.files.get((await row(f.id)).driveId!)!.drive, "SD");
  assert.equal(await read(old[0].id), Buffer.from(old[0].data!).toString(), "still in My Drive");
  // Binned by hand meanwhile: the files in it come over all the same.
  google.files.get(first)!.trashed = true;
  assert.deepEqual(await m.relocateFiles(), { moved: 3, left: 0, error: null });
  assert.deepEqual(await Promise.all(old.map(async (x) => (await row(x.id)).driveId)), ids);
  assert.ok(ids.every((id) => google.files.get(id!)!.drive === "SD" && google.files.get(id!)!.parents![0] === "bersama"));
  assert.equal(await read(old[2].id), Buffer.from(old[2].data!).toString());
  assert.equal((await drive()).old, undefined);
  assert.equal(await m.relocateFiles(), null);
});

test("one file that Google will not move is kept, tried again, and does not hold up the others", async () => {
  await connect();
  const files = [await add("a.png"), await add("b.png"), await add("c.png")];
  await m.moveFiles();
  await m.connectSharedDrive("a", sharedFolder());
  const bad = (await row(files[0].id)).driveId!;
  google.fail = (method, url) => (method === "PATCH" && url.pathname.endsWith(bad) ? err(403, "The user does not have sufficient permissions for this file.") : null);
  const r = await m.relocateFiles();
  assert.deepEqual([r?.moved, r?.left, r?.error?.code], [2, 1, "driveReadOnly"]);
  assert.ok(await read(files[0].id));
  google.fail = null;
  assert.deepEqual(await m.relocateFiles(), { moved: 1, left: 0, error: null });
});

test("a folder that cannot be used is refused with the reason, and the working connection stays", async () => {
  await connect();
  await add("a.png");
  await m.moveFiles();
  const before = await drive();
  const mine = google.files.get(before.folderId!)!;
  mine.mimeType = FOLDER;
  sharedFolder();
  google.files.set("foto", { id: "foto", name: "foto", mimeType: "image/png", owner: "-", drive: "SD" });
  const why = async (picked: string | null, account = "a") => (await m.connectSharedDrive(account, picked)).code;
  assert.deepEqual([await why(null), await why("foto"), await why("hilang"), await why(mine.id)], ["driveNoFolder", "driveNoFolder", "driveGone", "driveNotShared"]);
  google.members = { a: "reader", b: "organizer" };
  assert.equal(await why("bersama"), "driveReadOnly");
  google.members.a = "writer"; // may add, but not delete
  assert.equal(await why("bersama"), "driveReadOnly");
  assert.equal(await why("bersama", "b"), "driveAccount", "cannot open the files of the first account");
  const { attempt, ...rest } = await drive();
  assert.equal(attempt?.code, "driveAccount");
  assert.deepEqual(rest, before);
  assert.equal((await m.checkDrive())?.ok, true);
  assert.equal((await drive()).attempt, undefined);
});

test("without access to the shared drive files wait here; they never go to My Drive instead", async () => {
  assert.equal((await m.connectSharedDrive("a", sharedFolder())).ok, true);
  google.members = {};
  const f = await add("a.png");
  assert.equal((await m.moveFiles())?.error?.code, "driveGone");
  assert.equal((await m.checkDrive())?.code, "driveGone");
  assert.equal((await connect("a")).code, "driveGone");
  assert.deepEqual([google.files.size, Boolean((await row(f.id)).data)], [1, true]);
  google.members = { a: "organizer" };
  assert.deepEqual(await m.moveFiles(), { moved: 1, left: 0, error: null });
  assert.equal((await drive()).test?.ok, true);
});

test("a Content manager cannot delete for good, so files of a deleted case go to the bin of the shared drive", async () => {
  google.members = { a: "fileOrganizer" };
  assert.equal((await m.connectSharedDrive("a", sharedFolder())).ok, true);
  const f = await add("a.png");
  await m.moveFiles();
  const id = (await row(f.id)).driveId!;
  await m.removeFromDrive([id], "CMP-X", userId);
  assert.equal(google.files.get(id)!.trashed, true);
  assert.equal((await dbMod.db.select().from(dbMod.schema.auditLog)).filter((l) => l.action === "drive_delete_failed").length, 0);
});

test("the portal's own folder, dragged to a shared drive by hand, goes on working there", async () => {
  await connect();
  const f = await add("a.png");
  await m.moveFiles();
  const folder = (await drive()).folderId!;
  for (const x of google.files.values()) x.drive = "SD";
  assert.equal(await read(f.id), Buffer.from(f.data!).toString());
  const g = await add("b.png");
  assert.deepEqual(await m.moveFiles(), { moved: 1, left: 0, error: null });
  assert.equal((await m.checkDrive())?.ok, true);
  const d = await drive();
  assert.deepEqual([d.folderId, d.sharedDriveId, google.files.get((await row(g.id)).driveId!)!.drive], [folder, "SD", "SD"]);
});

test("a video goes to Drive in chunks and is read back, whole and by range", async () => {
  await connect();
  const data = Buffer.from("video-" + "x".repeat(500));
  const attachmentId = "11111111-1111-4111-8111-111111111111";
  const started = await m.startVideoUpload({ name: "klip.mp4", mime: "video/mp4", size: data.length, attachmentId });
  assert.ok(started && "uploadUrl" in started);
  const url = (started as { uploadUrl: string }).uploadUrl;
  const chunk = 64;
  let last: Awaited<ReturnType<typeof m.uploadVideoChunk>> = { done: false };
  for (let off = 0; off < data.length; off += chunk) {
    const end = Math.min(off + chunk, data.length);
    last = await m.uploadVideoChunk(url, `bytes ${off}-${end - 1}/${data.length}`, new Uint8Array(data.subarray(off, end)));
    if (end < data.length) assert.deepEqual(last, { done: false });
  }
  assert.ok("done" in last && last.done === true);
  const file = (last as { done: true; file: { id: string; appProperties?: Record<string, string> } }).file;
  assert.equal(file.appProperties?.attachmentId, attachmentId);
  assert.deepEqual(Buffer.from(await new Response((await m.openFromDrive(file.id))!.stream).arrayBuffer()), data);
  const part = await m.openFromDrive(file.id, "bytes=5-9");
  assert.ok(part);
  assert.equal(part!.status, 206);
  assert.equal(part!.contentRange, `bytes 5-9/${data.length}`);
  assert.deepEqual(Buffer.from(await new Response(part!.stream).arrayBuffer()), data.subarray(5, 10));
});

test("a chunk may only ever be sent to a Google upload session", async () => {
  await connect();
  const r = await m.uploadVideoChunk("https://evil.example.com/upload/x", "bytes 0-9/10", new Uint8Array(10));
  assert.ok("code" in r);
});

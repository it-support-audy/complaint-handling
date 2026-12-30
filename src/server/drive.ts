import { createHash, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { askGoogle, googleToken } from "./google-api";
import { classify, getIntegrations, isState, saveIntegrations, type GoogleError, type Integrations, type TestState } from "./integrations";
import { open, seal } from "./secret-box";

/**
 * Keeps the files of complaints in Google Drive.
 *  - An upload always lands in the database first. Once it belongs to a case it is moved to Drive, and
 *    leaves the database only after Google confirms the same checksum. So a problem with Google
 *    never blocks an upload: the file waits and is tried again with the next upload and once a day.
 *  - The app may only see files it created itself and a folder picked for it (scope drive.file). They are
 *    in one folder: its own in My Drive of the connected account, or one in a shared drive, where they
 *    outlive that account. The app shares nothing: people open files through it, which checks their access.
 */

const { attachments, auditLog, complaints } = schema;

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const ABOUT = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)";
/** Without this Google answers "not found" for everything in a shared drive. */
const ALL = "supportsAllDrives=true";
const file = (id: string, query = "") => `${FILES}/${encodeURIComponent(id)}?${ALL}${query ? `&${query}` : ""}`;
const FOLDER_NAME = "PEQM-Portal - Lampiran komplain";
const FOLDER_MIME = "application/vnd.google-apps.folder";

type Drive = NonNullable<Integrations["drive"]>;
const state = (ok: boolean, code: TestState["code"], detail = ""): TestState => ({ ok, code, detail: detail.slice(0, 400), at: new Date().toISOString() });

function explain(status: number, body: unknown): TestState {
  const c = classify(status, body as GoogleError);
  if (/storage quota/i.test(c.detail)) return { ...c, code: "driveFull" };
  // Said of a person's role in a shared drive; the line below is about the permission given to the app.
  if (/specified parent|not have sufficient permission/i.test(c.detail)) return { ...c, code: "driveReadOnly" };
  if (/insufficient.*(scope|permission)/i.test(c.detail)) return { ...c, code: "driveScope" };
  return c;
}

const ask = <T>(refresh: string, url: string, init: RequestInit = {}) => askGoogle<T>(refresh, url, init, explain);
const json = (method: string, body: object): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* ---------------- Connection ---------------- */

const inDrive = async () => (await db.select({ n: count() }).from(attachments).where(isNotNull(attachments.driveId)))[0].n;

const FOLDER_FIELDS = "fields=id,name,mimeType,trashed,driveId,capabilities(canAddChildren)";
type Folder = { id: string; name: string; mimeType?: string; trashed?: boolean; driveId?: string; capabilities?: { canAddChildren?: boolean } };
/** Where the files are kept; `sharedDriveId` only when that is in a shared drive. */
type Place = Pick<Drive, "folderName" | "sharedDriveId"> & { folderId: string };
const placeOf = (f: Folder): Place => ({ folderId: f.id, folderName: f.name, sharedDriveId: f.driveId });

/** The folder, taken out of the bin if it is in there. Null when it does not exist, or not for this account. */
async function openFolder(refresh: string, folderId: string): Promise<Place | null | TestState> {
  const r = await ask<Folder>(refresh, file(folderId, FOLDER_FIELDS));
  if (isState(r)) return r;
  if ("missing" in r) return null;
  if (r.body.trashed) {
    // Left in the bin, Google would delete the folder and every file in it after 30 days.
    const back = await ask(refresh, file(folderId, "fields=id"), json("PATCH", { trashed: false }));
    if (isState(back)) return back;
  }
  return placeOf(r.body);
}

/** Finds the folder again or makes it. When another account cannot see it while files are in it, that is the wrong account. */
async function ensureFolder(refresh: string, drive: Drive | undefined, sameAccount: boolean): Promise<Place | TestState> {
  if (drive?.folderId) {
    const found = await openFolder(refresh, drive.folderId);
    if (found) return found;
    if (!sameAccount && (await inDrive())) return state(false, "driveAccount");
    // Never quietly back to My Drive: someone chose the shared drive. Files wait in the database meanwhile.
    if (drive.sharedDriveId) return state(false, "driveGone");
  }
  const made = await ask<{ id: string }>(refresh, `${FILES}?${ALL}&fields=id`, json("POST", { name: FOLDER_NAME, mimeType: FOLDER_MIME }));
  if (isState(made)) return made;
  return "body" in made ? { folderId: made.body.id, folderName: FOLDER_NAME, sharedDriveId: undefined } : state(false, "http", "HTTP 404");
}

/** A connection that works stays as it is; what went wrong with the new one is shown next to it. */
export async function connectFailed(test: TestState): Promise<TestState> {
  const s = await getIntegrations();
  await saveIntegrations({ ...s, drive: { ...s.drive, [s.drive?.refreshToken ? "attempt" : "test"]: test } });
  return test;
}

/** Stores the account that came back from Google's consent screen, if the files can live there. */
export async function connectDrive(refreshToken: string, email: string | undefined): Promise<TestState> {
  const before = (await getIntegrations()).drive;
  const place = await ensureFolder(refreshToken, before, Boolean(email) && email === before?.email);
  if (isState(place)) return connectFailed(place);
  const test = state(true, "ok");
  // "Since when" stays the same on a reconnect with the same folder, so files that waited meanwhile are moved too.
  const connectedAt = before?.folderId === place.folderId && before.connectedAt ? before.connectedAt : test.at;
  await saveIntegrations({ ...(await getIntegrations()), drive: { ...place, old: before?.old, refreshToken: seal(refreshToken), email, connectedAt, test } });
  return test;
}

/** Whether this account can open the files that are in Drive already; a few are enough to tell. */
async function seesFiles(refresh: string) {
  const some = await db.select({ driveId: attachments.driveId }).from(attachments).where(isNotNull(attachments.driveId)).orderBy(desc(attachments.createdAt)).limit(3);
  for (const f of some) if ("body" in (await ask(refresh, file(f.driveId!, "fields=id")))) return true;
  return !some.length;
}

/** Checks that files can be kept in the folder someone picked on Google's screen, by putting one in and taking it out. */
async function tryShared(refresh: string, picked: string | null): Promise<{ place: Place; email: string | undefined } | TestState> {
  if (!picked) return state(false, "driveNoFolder");
  const r = await ask<Folder>(refresh, file(picked, FOLDER_FIELDS));
  if (isState(r)) return r;
  if ("missing" in r || r.body.trashed) return state(false, "driveGone");
  if (r.body.mimeType !== FOLDER_MIME) return state(false, "driveNoFolder");
  if (!r.body.driveId) return state(false, "driveNotShared");
  if (r.body.capabilities?.canAddChildren === false) return state(false, "driveReadOnly");
  // Google's folder chooser may not ask for the e-mail address, so Drive has to tell who this is.
  const who = await ask<{ user?: { emailAddress?: string } }>(refresh, ABOUT);
  if (isState(who)) return who;
  const email = "body" in who ? who.body.user?.emailAddress : undefined;
  if ((!email || email !== (await getIntegrations()).drive?.email) && !(await seesFiles(refresh))) return state(false, "driveAccount");
  const probe = await upload({ refresh, folderId: picked }, { name: "PEQM-Portal - tes koneksi.txt", mime: "text/plain", data: Buffer.from("Tes koneksi dari PEQM-Portal. Boleh dihapus.") });
  if (isState(probe)) return probe;
  if ("missing" in probe) return state(false, "driveReadOnly", "HTTP 404");
  const gone = await remove(refresh, probe.body.id);
  if (isState(gone)) return state(false, "driveReadOnly", gone.detail);
  return { place: placeOf(r.body), email };
}

/** Keeps files in a folder of a shared drive from now on. Files in the earlier folder stay readable until relocateFiles() brings them over. */
export async function connectSharedDrive(refreshToken: string, picked: string | null): Promise<TestState> {
  const r = await tryShared(refreshToken, picked);
  if (isState(r)) return connectFailed(r);
  const s = await getIntegrations();
  const before = s.drive;
  const test = state(true, "ok");
  const old = [...(before?.old ?? []), ...(before?.folderId ? [{ folderId: before.folderId, sharedDriveId: before.sharedDriveId }] : [])].filter((o) => o.folderId !== r.place.folderId);
  const connectedAt = before?.refreshToken && before.connectedAt ? before.connectedAt : test.at;
  await saveIntegrations({ ...s, drive: { ...r.place, old: old.length && (await inDrive()) ? old : undefined, refreshToken: seal(refreshToken), email: r.email, connectedAt, test } });
  return test;
}

async function connection(): Promise<{ drive: Drive; refresh: string; folderId: string } | null> {
  const { drive } = await getIntegrations();
  const refresh = open(drive?.refreshToken);
  return drive && refresh && drive.folderId ? { drive, refresh, folderId: drive.folderId } : null;
}

async function remember(test: TestState) {
  const s = await getIntegrations();
  if (s.drive?.refreshToken) await saveIntegrations({ ...s, drive: { ...s.drive, test } });
}

export async function checkDrive(): Promise<TestState | null> {
  const c = await connection();
  if (!c) return null;
  const place = await ensureFolder(c.refresh, c.drive, true);
  const test = isState(place) ? place : state(true, "ok");
  const s = await getIntegrations();
  // Also notices when someone dragged the folder into a shared drive: Google keeps its id.
  await saveIntegrations({ ...s, drive: { ...s.drive, test, attempt: undefined, ...(isState(place) ? {} : place) } });
  return test;
}

export type DriveFiles = { moved: number; waiting: number; waitingBytes: number };

/** How many files of cases are in Drive, and how many (and how much) are still in the database. */
export async function driveFiles(): Promise<DriveFiles> {
  const [r] = await db
    .select({
      moved: sql<number>`count(*) filter (where ${attachments.driveId} is not null)`.mapWith(Number),
      waiting: sql<number>`count(*) filter (where ${attachments.driveId} is null)`.mapWith(Number),
      waitingBytes: sql<number>`coalesce(sum(${attachments.size}) filter (where ${attachments.driveId} is null), 0)`.mapWith(Number),
    })
    .from(attachments)
    .where(isNotNull(attachments.complaintId));
  return r;
}

/* ---------------- Files ---------------- */

async function upload(c: { refresh: string; folderId: string }, f: { name: string; mime: string; data: Uint8Array }) {
  const boundary = `peqm-${randomUUID()}`;
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: f.name, parents: [c.folderId] })}\r\n--${boundary}\r\nContent-Type: ${f.mime}\r\n\r\n`;
  const body = Buffer.concat([Buffer.from(head), f.data, Buffer.from(`\r\n--${boundary}--`)]);
  return ask<{ id: string; md5Checksum?: string }>(c.refresh, `${UPLOAD}?uploadType=multipart&${ALL}&fields=id,md5Checksum`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
}

/** A resumable upload, for large files (video). Returns the session URL the bytes are sent to in chunks. */
export async function startVideoUpload(meta: { name: string; mime: string; size: number; attachmentId: string }): Promise<{ uploadUrl: string } | TestState | null> {
  const c = await connection();
  if (!c) return null;
  for (const retry of [false, true]) {
    const t = await googleToken(c.refresh, retry);
    if (!("token" in t)) return t;
    let res: Response;
    try {
      // Ask for the fields we verify on completion; Drive's final response is otherwise minimal.
      res = await fetch(`${UPLOAD}?uploadType=resumable&${ALL}&fields=id,size,appProperties`, {
        method: "POST",
        headers: { Authorization: `Bearer ${t.token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": meta.mime, "X-Upload-Content-Length": String(meta.size) },
        body: JSON.stringify({ name: meta.name, parents: [c.folderId], mimeType: meta.mime, appProperties: { attachmentId: meta.attachmentId } }),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
    } catch {
      return state(false, "http", "network");
    }
    const loc = res.headers.get("location");
    await res.body?.cancel();
    if (res.ok && loc) return { uploadUrl: loc };
    if (res.status === 401 && !retry) continue;
    return explain(res.status, {});
  }
  return null;
}

/** The session URL from startVideoUpload is a Google capability: a chunk may only ever be sent there. */
const isUploadSession = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "www.googleapis.com" || u.hostname.endsWith(".googleapis.com")) && u.pathname.startsWith("/upload/");
  } catch {
    return false;
  }
};

export type ChunkResult = { done: false } | { done: true; file: { id: string; size?: string; mimeType?: string; md5Checksum?: string; appProperties?: Record<string, string> } } | TestState;

/** Sends one chunk to the resumable session. 308 = more to come; a final 200 returns the file. */
export async function uploadVideoChunk(uploadUrl: string, contentRange: string, chunk: Uint8Array): Promise<ChunkResult> {
  if (!isUploadSession(uploadUrl)) return state(false, "http", "bad upload url");
  if (!/^bytes \d+-\d+\/\d+$/.test(contentRange)) return state(false, "http", "bad range");
  let res: Response;
  try {
    // The session URL carries its own credential; no Authorization header is sent.
    res = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": contentRange }, body: Buffer.from(chunk), signal: AbortSignal.timeout(60_000), cache: "no-store" });
  } catch {
    return state(false, "http", "network");
  }
  if (res.status === 308) {
    await res.body?.cancel();
    return { done: false };
  }
  if (res.ok) {
    const file = await res.json().catch(() => null);
    return file?.id ? { done: true, file } : state(false, "http", "no id");
  }
  const body = await res.json().catch(() => ({}));
  return explain(res.status, body);
}

/** In a shared drive only a Manager may delete for good. A Content manager can bin it, and Google empties the bin after 30 days. */
async function remove(refresh: string, driveId: string) {
  const r = await ask(refresh, file(driveId), { method: "DELETE" });
  const refused = isState(r) ? r.code === "driveReadOnly" || r.code === "denied" : "missing" in r;
  return refused ? ask(refresh, file(driveId, "fields=id"), json("PATCH", { trashed: true })) : r;
}

/**
 * Moves files of cases from the database to Drive, one at a time. Only files uploaded since Drive was
 * connected, unless `all`: older ones are moved when an admin asks for it. Null = not connected.
 */
export async function moveFiles({ all = false, budgetMs = 30_000 }: { all?: boolean; budgetMs?: number } = {}): Promise<{ moved: number; left: number; error: TestState | null } | null> {
  const c = await connection();
  if (!c) return null;
  const deadline = Date.now() + budgetMs;
  const due = and(isNotNull(attachments.complaintId), isNull(attachments.driveId), isNotNull(attachments.data), all || !c.drive.connectedAt ? undefined : gte(attachments.createdAt, new Date(c.drive.connectedAt)));
  const skipped: string[] = [];
  let moved = 0;
  let error: TestState | null = null;
  while (Date.now() < deadline) {
    const [f] = await db
      .select({ id: attachments.id, name: attachments.name, mime: attachments.mime, data: attachments.data, code: complaints.code })
      .from(attachments)
      .innerJoin(complaints, eq(complaints.id, attachments.complaintId))
      .where(and(due, skipped.length ? notInArray(attachments.id, skipped) : undefined))
      .orderBy(asc(attachments.createdAt))
      .limit(1);
    if (!f?.data) break;
    const r = await upload(c, { name: `${f.code ?? "Kasus"} - ${f.name}`, mime: f.mime, data: f.data });
    if ("missing" in r) {
      // Someone deleted the folder for good: go on in a new one.
      const place = await ensureFolder(c.refresh, c.drive, true);
      if (isState(place) || place.folderId === c.folderId) {
        error = isState(place) ? place : state(false, "http", "HTTP 404");
        break;
      }
      c.folderId = place.folderId;
      const s = await getIntegrations();
      await saveIntegrations({ ...s, drive: { ...s.drive, ...place } });
      continue;
    }
    if (isState(r)) {
      error = r;
      // Google refusing one file must not hold up the others; anything else hits them all.
      if (r.code !== "http") break;
      skipped.push(f.id);
      continue;
    }
    if (r.body.md5Checksum !== createHash("md5").update(f.data).digest("hex")) {
      error = state(false, "http", "Checksum mismatch");
      skipped.push(f.id);
      await remove(c.refresh, r.body.id);
      continue;
    }
    // Nothing updated: another run moved it first, or the case was deleted meanwhile. Then this copy goes.
    const done = await db.update(attachments).set({ driveId: r.body.id, data: null }).where(and(eq(attachments.id, f.id), isNull(attachments.driveId))).returning({ id: attachments.id });
    if (done.length) moved++;
    else await remove(c.refresh, r.body.id);
  }
  if (error) await remember(error);
  else if (moved && !c.drive.test?.ok) await remember(state(true, "ok"));
  const [{ n: left }] = await db.select({ n: count() }).from(attachments).where(due);
  return { moved, left, error };
}

/** The ids of the portal's files in a folder. */
async function filesIn(refresh: string, from: { folderId: string; sharedDriveId?: string }): Promise<string[] | TestState> {
  // Out of the bin first: files in a binned folder are not listed, and would be deleted with it.
  const folder = await openFolder(refresh, from.folderId);
  if (isState(folder)) return folder;
  if (!folder) return [];
  const url = new URL(`${FILES}?${ALL}&includeItemsFromAllDrives=true&pageSize=1000&fields=nextPageToken,files(id)`);
  url.searchParams.set("q", `'${from.folderId}' in parents and trashed = false`);
  if (folder.sharedDriveId) {
    url.searchParams.set("corpora", "drive");
    url.searchParams.set("driveId", folder.sharedDriveId);
  }
  const ids: string[] = [];
  for (;;) {
    const r = await ask<{ files?: { id: string }[]; nextPageToken?: string }>(refresh, url.toString());
    if (isState(r)) return r;
    if ("missing" in r) return state(false, "http", "HTTP 404");
    ids.push(...(r.body.files ?? []).map((f) => f.id));
    if (!r.body.nextPageToken) return ids;
    url.searchParams.set("pageToken", r.body.nextPageToken);
  }
}

/**
 * Brings files that are still in an earlier folder to the one chosen later. A file keeps its id in
 * Google, so nothing changes in the database and it can be opened all the while. Null = nothing to do.
 */
export async function relocateFiles(budgetMs = 25_000): Promise<{ moved: number; left: number; error: TestState | null } | null> {
  const c = await connection();
  if (!c?.drive.old?.length) return null;
  const target = await openFolder(c.refresh, c.folderId);
  if (!target || isState(target)) return { moved: 0, left: 1, error: target ?? state(false, "driveGone") };
  const deadline = Date.now() + budgetMs;
  const done: string[] = [];
  let moved = 0;
  let left = 0;
  let error: TestState | null = null;
  let stop = false;
  for (const from of c.drive.old) {
    const ids = await filesIn(c.refresh, from);
    if (isState(ids)) {
      error = ids;
      left++;
      continue;
    }
    let rest = ids.length;
    for (const id of ids) {
      if (stop || Date.now() >= deadline) break;
      const r = await ask(c.refresh, file(id, `addParents=${c.folderId}&removeParents=${from.folderId}&fields=id`), json("PATCH", {}));
      if ("body" in r) {
        moved++;
        rest--;
        continue;
      }
      error = isState(r) ? r : state(false, "http", "HTTP 404");
      // Google refusing one file must not hold up the others; anything else hits them all.
      stop = !["http", "denied", "driveReadOnly"].includes(error.code);
    }
    left += rest;
    if (!rest) done.push(from.folderId);
  }
  const s = await getIntegrations();
  const old = s.drive?.old?.filter((o) => !done.includes(o.folderId));
  await saveIntegrations({ ...s, drive: { ...s.drive, old: old?.length ? old : undefined } });
  return { moved, left, error };
}

export type DriveRead = { stream: ReadableStream<Uint8Array>; status: number; contentRange: string | null; length: number | null };

/** The content of a file in Drive, or null when it cannot be read. With a Range, Google answers 206 for part of it (video seeking). */
export async function openFromDrive(driveId: string, range?: string | null): Promise<DriveRead | null> {
  const c = await connection();
  if (!c) return null;
  for (const retry of [false, true]) {
    const t = await googleToken(c.refresh, retry);
    if (!("token" in t)) return null;
    try {
      const res = await fetch(file(driveId, "alt=media"), { headers: { Authorization: `Bearer ${t.token}`, ...(range ? { Range: range } : {}) }, signal: AbortSignal.timeout(60_000), cache: "no-store" });
      if (res.ok && res.body) {
        const len = res.headers.get("content-length");
        return { stream: res.body, status: res.status, contentRange: res.headers.get("content-range"), length: len ? Number(len) : null };
      }
      await res.body?.cancel();
      if (res.status === 401 && !retry) continue;
      console.error(`[drive] reading a file failed: HTTP ${res.status}`);
    } catch (e) {
      console.error(`[drive] reading a file failed: ${e instanceof Error ? e.name : "error"}`);
    }
    return null;
  }
  return null;
}

/** Deletes the files of a deleted case. What Google does not delete is written to the audit log, to do by hand. */
export async function removeFromDrive(driveIds: string[], code: string | null, userId: string) {
  const c = await connection();
  const left: string[] = [];
  for (const id of driveIds) if (!c || isState(await remove(c.refresh, id))) left.push(id);
  if (left.length) await db.insert(auditLog).values({ userId, action: "drive_delete_failed", entity: "complaint", entityId: code, detail: { driveIds: left } });
}

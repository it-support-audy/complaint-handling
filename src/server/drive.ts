import { createHash, randomUUID } from "node:crypto";
import { and, asc, count, eq, gte, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { call, classify, gbpAccessToken, getIntegrations, isState, saveIntegrations, type GoogleError, type Integrations, type TestState } from "./integrations";
import { open, seal } from "./secret-box";

/**
 * Keeps the files of complaints in Google Drive.
 *  - An upload always lands in the database first. Once it belongs to a case it is moved to Drive, and
 *    leaves the database only after Google confirms the same checksum. So a problem with Google
 *    never blocks an upload: the file waits and is tried again with the next upload and once a day.
 *  - The app may only see files it created itself (scope drive.file), in one folder of the connected
 *    account. Nothing is shared: people open files through the app, which checks their access.
 */

const { attachments, auditLog, complaints } = schema;

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_NAME = "PEQM-Portal - Lampiran komplain";
const FOLDER_MIME = "application/vnd.google-apps.folder";
/** Access tokens live an hour. */
const TOKEN_MS = 45 * 60_000;

type Drive = NonNullable<Integrations["drive"]>;
const state = (ok: boolean, code: TestState["code"], detail = ""): TestState => ({ ok, code, detail: detail.slice(0, 400), at: new Date().toISOString() });

function explain(status: number, body: unknown): TestState {
  const c = classify(status, body as GoogleError);
  if (/storage quota/i.test(c.detail)) return { ...c, code: "driveFull" };
  if (/insufficient.*(scope|permission)/i.test(c.detail)) return { ...c, code: "driveScope" };
  return c;
}

let cached: { key: string; token: string; until: number } | null = null;

async function tokenFor(refresh: string, fresh = false): Promise<{ token: string } | TestState> {
  if (!fresh && cached?.key === refresh && cached.until > Date.now()) return { token: cached.token };
  const { gbp } = await getIntegrations();
  const secret = open(gbp?.clientSecret);
  if (!gbp?.clientId || !secret) return state(false, "invalidClient");
  const t = await gbpAccessToken(gbp.clientId, secret, refresh);
  if ("token" in t) cached = { key: refresh, token: t.token, until: Date.now() + TOKEN_MS };
  return t;
}

/** One JSON request to Drive. `missing`: the file does not exist, or not for this account. */
async function ask<T>(refresh: string, url: string, init: RequestInit = {}): Promise<{ body: T } | { missing: true } | TestState> {
  for (let retry = false; ; retry = true) {
    const t = await tokenFor(refresh, retry);
    if (!("token" in t)) return t;
    const r = await call(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${t.token}` } });
    if (isState(r)) return r;
    if (r.res.ok) return { body: r.body as T };
    if (r.res.status === 401 && !retry) continue; // the cached token was withdrawn
    if (r.res.status === 404) return { missing: true };
    return explain(r.res.status, r.body);
  }
}
const json = (method: string, body: object): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* ---------------- Connection ---------------- */

const inDrive = async () => (await db.select({ n: count() }).from(attachments).where(isNotNull(attachments.driveId)))[0].n;

/** Finds the folder again or makes it. When another account cannot see it while files are in it, that is the wrong account. */
async function ensureFolder(refresh: string, folderId: string | undefined, sameAccount: boolean): Promise<{ id: string } | TestState> {
  if (folderId) {
    const r = await ask<{ trashed?: boolean }>(refresh, `${FILES}/${folderId}?fields=id,trashed`);
    if (isState(r)) return r;
    if ("body" in r) {
      if (!r.body.trashed) return { id: folderId };
      // Left in the bin, Google would delete the folder and every file in it after 30 days.
      const back = await ask(refresh, `${FILES}/${folderId}?fields=id`, json("PATCH", { trashed: false }));
      return isState(back) ? back : { id: folderId };
    }
    if (!sameAccount && (await inDrive())) return state(false, "driveAccount");
  }
  const made = await ask<{ id: string }>(refresh, `${FILES}?fields=id`, json("POST", { name: FOLDER_NAME, mimeType: FOLDER_MIME }));
  if (isState(made)) return made;
  return "body" in made ? { id: made.body.id } : state(false, "http", "HTTP 404");
}

/** Stores the account that came back from Google's consent screen, if the files can live there. */
export async function connectDrive(refreshToken: string, email: string | undefined): Promise<TestState> {
  const before = (await getIntegrations()).drive;
  const folder = await ensureFolder(refreshToken, before?.folderId, Boolean(email) && email === before?.email);
  const s = await getIntegrations();
  if (isState(folder)) {
    // The account that works now stays connected.
    if (!before?.refreshToken) await saveIntegrations({ ...s, drive: { ...before, test: folder } });
    return folder;
  }
  const test = state(true, "ok");
  // "Since when" stays the same on a reconnect with the same folder, so files that waited meanwhile are moved too.
  const connectedAt = before?.folderId === folder.id && before.connectedAt ? before.connectedAt : test.at;
  await saveIntegrations({ ...s, drive: { refreshToken: seal(refreshToken), email, folderId: folder.id, connectedAt, test } });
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
  const folder = await ensureFolder(c.refresh, c.folderId, true);
  const test = isState(folder) ? folder : state(true, "ok");
  const s = await getIntegrations();
  await saveIntegrations({ ...s, drive: { ...s.drive, test, ...(isState(folder) ? {} : { folderId: folder.id }) } });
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
  return ask<{ id: string; md5Checksum?: string }>(c.refresh, `${UPLOAD}?uploadType=multipart&fields=id,md5Checksum`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
}

const remove = (refresh: string, driveId: string) => ask(refresh, `${FILES}/${driveId}`, { method: "DELETE" });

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
      const folder = await ensureFolder(c.refresh, c.folderId, true);
      if (isState(folder) || folder.id === c.folderId) {
        error = isState(folder) ? folder : state(false, "http", "HTTP 404");
        break;
      }
      c.folderId = folder.id;
      const s = await getIntegrations();
      await saveIntegrations({ ...s, drive: { ...s.drive, folderId: folder.id } });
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

/** The content of a file in Drive, or null when it cannot be read. */
export async function openFromDrive(driveId: string): Promise<ReadableStream<Uint8Array> | null> {
  const c = await connection();
  if (!c) return null;
  for (const retry of [false, true]) {
    const t = await tokenFor(c.refresh, retry);
    if (!("token" in t)) return null;
    try {
      const res = await fetch(`${FILES}/${encodeURIComponent(driveId)}?alt=media`, { headers: { Authorization: `Bearer ${t.token}` }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
      if (res.ok) return res.body;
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

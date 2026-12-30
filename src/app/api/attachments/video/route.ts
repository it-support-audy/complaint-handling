import { and, eq, isNull, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { isVideoMime, videoType } from "@/lib/file-type";
import { can } from "@/lib/rbac";
import { MAX_VIDEO_BYTES, VIDEO_CHUNK } from "@/server/attachments";
import { startVideoUpload, uploadVideoChunk } from "@/server/drive";
import { getCurrentUser } from "@/server/session";

const { attachments } = schema;

// Streaming a chunk to Drive can take a while; give the function room instead of the platform default.
export const runtime = "nodejs";
export const maxDuration = 60;

const bad = (error: string, status = 400, detail?: string) => Response.json(detail ? { error, detail } : { error }, { status });

async function caller() {
  const user = await getCurrentUser();
  const perms = user?.role.permissions ?? {};
  return user && (can(perms, "case", "V") || can(perms, "log", "C")) ? user : null;
}

/** Start a video upload: makes the attachment row and opens a resumable session in Drive. */
export async function POST(request: Request) {
  const user = await caller();
  if (!user) return bad("common.forbidden", 403);

  const body = (await request.json().catch(() => null)) as { name?: unknown; size?: unknown; mime?: unknown } | null;
  const size = Number(body?.size);
  const mime = String(body?.mime ?? "");
  if (!Number.isInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES) return bad("files.tooBigVideo", 413);
  if (!isVideoMime(mime)) return bad("files.badTypeVideo", 415);
  const name = String(body?.name ?? "").replace(/[\\/\r\n"]/g, "_").slice(0, 120) || "video";

  // Uploads that were never attached to anything are removed after a day.
  await db.delete(attachments).where(and(isNull(attachments.complaintId), lt(attachments.createdAt, new Date(Date.now() - 86_400_000))));
  const [row] = await db.insert(attachments).values({ name, mime, size, uploadedById: user.id }).returning({ id: attachments.id });

  const session = await startVideoUpload({ name, mime, size, attachmentId: row.id });
  if (!session || "code" in session) {
    await db.delete(attachments).where(eq(attachments.id, row.id));
    const detail = session ? `${session.code}: ${session.detail}`.slice(0, 180) : undefined;
    return bad(session ? "files.driveError" : "files.noDrive", session ? 502 : 409, detail);
  }
  return Response.json({ id: row.id, uploadUrl: session.uploadUrl, chunkSize: VIDEO_CHUNK });
}

/** Send one chunk to Drive. The last chunk returns the finished file and links it to the row. */
export async function PATCH(request: Request) {
  const user = await caller();
  if (!user) return bad("common.forbidden", 403);

  const id = request.headers.get("x-attachment-id") ?? "";
  const uploadUrl = request.headers.get("x-upload-url") ?? "";
  const contentRange = request.headers.get("content-range") ?? "";
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !m) return bad("common.failed", 400, "range");
  const [start, end, total] = [Number(m[1]), Number(m[2]), Number(m[3])];

  const [row] = await db.select().from(attachments).where(and(eq(attachments.id, id), eq(attachments.uploadedById, user.id), isNull(attachments.complaintId), isNull(attachments.driveId)));
  if (!row || total !== row.size || end < start || end >= total) return bad("common.failed", 400, "row");

  const chunk = new Uint8Array(await request.arrayBuffer());
  if (chunk.length !== end - start + 1 || chunk.length > VIDEO_CHUNK + 1024) return bad("common.failed", 400, "chunk");

  // The first chunk carries the file header: refuse anything that is not really a video.
  if (start === 0) {
    const kind = videoType(chunk);
    if (!kind) {
      await db.delete(attachments).where(eq(attachments.id, id));
      return bad("files.badTypeVideo", 415);
    }
    if (kind !== row.mime) await db.update(attachments).set({ mime: kind }).where(eq(attachments.id, id));
  }

  const r = await uploadVideoChunk(uploadUrl, contentRange, chunk);
  if ("code" in r) return bad("files.driveError", 502, `${r.code}: ${r.detail}`.slice(0, 180));
  if (!r.done) return Response.json({ done: false });

  // The resumable session was opened by this server for this row, with that id baked into its metadata.
  // Drive's final response may omit appProperties/size, so verify them only when it returns them.
  if ((r.file.appProperties && r.file.appProperties.attachmentId !== id) || (r.file.size && Number(r.file.size) !== total)) return bad("common.failed", 400, "verify");
  const [saved] = await db.update(attachments).set({ driveId: r.file.id }).where(and(eq(attachments.id, id), isNull(attachments.driveId))).returning({ id: attachments.id, name: attachments.name, size: attachments.size, mime: attachments.mime });
  return saved ? Response.json({ done: true, ...saved }) : bad("common.failed", 400, "save");
}

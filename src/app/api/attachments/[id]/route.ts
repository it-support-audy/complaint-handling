import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can } from "@/lib/rbac";
import { openFromDrive } from "@/server/drive";
import { getCurrentUser, withVisibility } from "@/server/session";

const { attachments, complaints } = schema;

/** Download a file. Linked files follow the case's visibility and the card they are in; unlinked ones only their uploader. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const [file] = await db.select().from(attachments).where(eq(attachments.id, id));
  if (!file) return new Response("Not found", { status: 404 });
  if (file.complaintId) {
    const perms = user.role.permissions;
    // A file follows the card it is shown in; the case info form (case E) also shows the case's own files.
    const allowed = file.postId ? can(perms, "caseThread", "V") : can(perms, "caseChrono", "V") || can(perms, "case", "E");
    if (!allowed) return new Response("Not found", { status: 404 });
    const [visible] = await db.select({ id: complaints.id }).from(complaints).where(withVisibility(user, "case", eq(complaints.id, file.complaintId)));
    if (!visible) return new Response("Not found", { status: 404 });
  } else if (file.uploadedById !== user.id) {
    return new Response("Not found", { status: 404 });
  }

  // next.config.ts adds the security headers, with a stricter policy for files.
  const inline = file.mime.startsWith("image/") || file.mime.startsWith("video/");
  const base: Record<string, string> = {
    "Content-Type": file.mime,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
  };
  const range = _request.headers.get("range");

  // Small files (images, PDF) sit in the database; video and relocated files are streamed from Drive.
  if (file.data) {
    const buf = new Uint8Array(file.data);
    const m = range && /^bytes=(\d+)-(\d*)$/.exec(range);
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
      if (start > end) return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": `bytes */${buf.length}` } });
      const part = buf.subarray(start, end + 1);
      return new Response(part, { status: 206, headers: { ...base, "Content-Range": `bytes ${start}-${end}/${buf.length}`, "Content-Length": String(part.length) } });
    }
    return new Response(buf, { headers: { ...base, "Content-Length": String(file.size) } });
  }

  // Files in Drive are passed on through here, so they follow the same access rules and never get a public link.
  const got = file.driveId ? await openFromDrive(file.driveId, range) : null;
  if (!got) return new Response("The file could not be read from Google Drive", { status: 502, headers: { "Cache-Control": "no-store" } });
  if (got.status === 206 && got.contentRange) {
    return new Response(got.stream, { status: 206, headers: { ...base, "Content-Range": got.contentRange, ...(got.length != null ? { "Content-Length": String(got.length) } : {}) } });
  }
  return new Response(got.stream, { headers: { ...base, "Content-Length": String(got.length ?? file.size) } });
}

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

  // Files in Drive are passed on through here, so they follow the same access rules and never get a public link.
  const body = file.data ? new Uint8Array(file.data) : file.driveId ? await openFromDrive(file.driveId) : null;
  if (!body) return new Response("The file could not be read from Google Drive", { status: 502, headers: { "Cache-Control": "no-store" } });

  const inline = file.mime.startsWith("image/");
  return new Response(body, {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, max-age=300",
    },
  });
}

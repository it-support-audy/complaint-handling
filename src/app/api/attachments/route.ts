import { and, isNull, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { can } from "@/lib/rbac";
import { ALLOWED_MIME, MAX_FILE_BYTES } from "@/server/attachments";
import { getCurrentUser } from "@/server/session";

const { attachments } = schema;

/** Upload one file. It stays unlinked until the post or complaint it belongs to is saved. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const perms = user?.role.permissions ?? {};
  if (!user || !(can(perms, "case", "V") || can(perms, "log", "C"))) return Response.json({ error: "common.forbidden" }, { status: 403 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "common.failed" }, { status: 400 });
  if (file.size === 0 || file.size > MAX_FILE_BYTES) return Response.json({ error: "files.tooBig" }, { status: 413 });
  if (!(ALLOWED_MIME as readonly string[]).includes(file.type)) return Response.json({ error: "files.badType" }, { status: 415 });

  const name = file.name.replace(/[\\/\r\n"]/g, "_").slice(0, 120) || "file";
  const data = new Uint8Array(await file.arrayBuffer());
  // Uploads that were never attached to anything are removed after a day.
  await db.delete(attachments).where(and(isNull(attachments.complaintId), lt(attachments.createdAt, new Date(Date.now() - 86_400_000))));
  const [row] = await db
    .insert(attachments)
    .values({ name, mime: file.type, size: file.size, data, uploadedById: user.id })
    .returning({ id: attachments.id, name: attachments.name, size: attachments.size, mime: attachments.mime });
  return Response.json(row);
}

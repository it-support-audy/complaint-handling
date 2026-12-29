import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { MAX_FILE_BYTES, MAX_FILES, MAX_VIDEO_BYTES, VIDEO_CHUNK } from "@/lib/attach";

const { attachments } = schema;

export { MAX_FILE_BYTES, MAX_FILES, MAX_VIDEO_BYTES, VIDEO_CHUNK };

export type AttachmentInfo = { id: string; name: string; size: number; mime: string };

/**
 * Links files the user uploaded (and that are not linked yet) to a complaint and optionally a post.
 * Ids that are not the user's own unlinked uploads are ignored.
 */
export async function linkAttachments(
  tx: Pick<typeof db, "update">,
  userId: string,
  ids: string[],
  target: { complaintId: string; postId?: string | null },
  max: number = MAX_FILES,
) {
  const clean = [...new Set(ids)].slice(0, max);
  if (!clean.length) return;
  await tx
    .update(attachments)
    .set({ complaintId: target.complaintId, postId: target.postId ?? null })
    .where(and(inArray(attachments.id, clean), eq(attachments.uploadedById, userId), isNull(attachments.complaintId)));
}

export const attachmentColumns = { id: attachments.id, name: attachments.name, size: attachments.size, mime: attachments.mime };

import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";

const { attachments } = schema;

/** 4 MB: requests to a Vercel function are capped at 4.5 MB. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_FILES = 5;
export const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;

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

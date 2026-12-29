const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

/**
 * What a file really is, read from its first bytes; null when it is none of the types the app accepts.
 * The browser goes by the file name, so its answer can be wrong: photos forwarded in a chat are often
 * WebP or PNG with a .jpg name.
 */
export function fileType(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  if (starts(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // "RIFF", four bytes of length, "WEBP".
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  // Some programs write a few bytes before "%PDF-"; readers look for it in the first 1024.
  if (new TextDecoder("latin1").decode(b.subarray(0, 1024)).includes("%PDF-")) return "application/pdf";
  return null;
}

export type VideoMime = "video/mp4" | "video/webm" | "video/quicktime";
export const VIDEO_MIME: VideoMime[] = ["video/mp4", "video/webm", "video/quicktime"];
export const isVideoMime = (mime: string): mime is VideoMime => (VIDEO_MIME as string[]).includes(mime);

/**
 * The video type by its first bytes, or null. Only the formats a browser can play inline:
 *  - MP4 / M4V / MOV share the ISO base media format: "ftyp" at byte 4, then a brand. "qt" = QuickTime.
 *  - WebM (Matroska) starts with the EBML marker.
 * As with fileType(), this ignores the file name, which the browser can get wrong.
 */
export function videoType(b: Uint8Array): VideoMime | null {
  if (starts(b, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  if (starts(b, [0x66, 0x74, 0x79, 0x70], 4)) return b[8] === 0x71 && b[9] === 0x74 ? "video/quicktime" : "video/mp4"; // "ftyp", brand "qt"
  return null;
}

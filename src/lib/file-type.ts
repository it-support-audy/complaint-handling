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

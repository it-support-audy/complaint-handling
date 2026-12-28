/** What an uploaded file is, by its content. Run: npm test */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileType } from "./file-type";

const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));

test("the accepted types are known by their first bytes", () => {
  assert.equal(fileType(bytes([0xff, 0xd8, 0xff, 0xe0], "JFIF")), "image/jpeg");
  assert.equal(fileType(bytes([0x89], "PNG\r\n", [0x1a, 0x0a])), "image/png");
  assert.equal(fileType(bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 ")), "image/webp");
  assert.equal(fileType(bytes("%PDF-1.7")), "application/pdf");
  assert.equal(fileType(bytes("\r\n\r\n%PDF-1.4")), "application/pdf");
});

test("anything else is refused", () => {
  for (const s of ["", "<script>alert(1)</script>", "<svg xmlns='http://www.w3.org/2000/svg'/>", "MZ\x90", "PK\x03\x04", "GIF89a", "RIFF1234WAVE", "PNG", `${" ".repeat(1024)}%PDF-1.4`]) assert.equal(fileType(bytes(s)), null, s.slice(0, 20));
});

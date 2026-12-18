import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts integration secrets (API keys, OAuth tokens, webhook URLs) before they are stored in
 * the database. The key is derived from AUTH_SECRET, so a database copy alone does not reveal
 * them. If AUTH_SECRET changes, stored secrets can no longer be read and must be pasted again.
 */
function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHash("sha256").update(`complaint-hub:integrations:${secret}`).digest();
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

/** The plain value, or null when it is missing or cannot be decrypted. */
export function open(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [v, iv, tag, body] = sealed.split(":");
    if (v !== "v1") return null;
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** "••••abcd": enough to recognise a stored value without showing it. */
export const hint = (plain: string) => `••••${plain.slice(-4)}`;

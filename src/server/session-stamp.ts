import { createHmac } from "node:crypto";

/**
 * Ties a session to the password it was opened with. The stamp is kept in the session cookie and compared
 * on every request, so a changed or reset password ends all sessions opened before. It cannot be turned
 * back into the password hash.
 */
export function sessionStamp(passwordHash: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`session:${passwordHash}`).digest("base64url").slice(0, 22);
}

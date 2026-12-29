const MINUTE = 60_000;

/** Signed out after this long without a sign of the user in any tab. */
export const IDLE_MS = 180 * MINUTE;
/** While someone is working, the session cookie is renewed at most this often. */
export const RENEW_MS = 5 * MINUTE;
/**
 * How long a session cookie lasts without being renewed. This is what signs out a closed browser or a
 * sleeping laptop. A little more than IDLE_MS, because the last renewal can be RENEW_MS older than the
 * last sign of the user.
 */
export const SESSION_SECONDS = (IDLE_MS + RENEW_MS + MINUTE) / 1000;
/** However busy someone is, one sign-in never lasts longer than this. */
export const SIGN_IN_MS = 720 * MINUTE;

/** What to do now, given when the user was last seen and when the cookie was last renewed. */
export function idleStep(now: number, seen: number, renewed: number): "leave" | "renew" | null {
  if (now - seen >= IDLE_MS) return "leave";
  return seen > renewed && now - renewed >= RENEW_MS ? "renew" : null;
}

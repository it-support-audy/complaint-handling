import { and, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

const { loginAttempts, auditLog } = schema;

/** Failed sign-ins counted per window; reaching the limit locks the key for LOCK_MINUTES. */
export const WINDOW_MINUTES = 15;
export const LOCK_MINUTES = 15;
const LIMITS = { email: 5, ip: 30 } as const;

type Key = { kind: keyof typeof LIMITS; value: string };

/**
 * Client IP for the per-IP limit. Behind Cloudflare set LOGIN_IP_HEADER=cf-connecting-ip
 * (and only allow traffic from Cloudflare), otherwise the first x-forwarded-for entry set by Vercel is used.
 */
export function clientIp(headers: Headers | undefined) {
  if (!headers) return null;
  const name = (process.env.LOGIN_IP_HEADER || "x-forwarded-for").toLowerCase();
  const raw = headers.get(name) ?? headers.get("x-real-ip");
  const ip = raw?.split(",")[0]?.trim();
  return ip ? ip.slice(0, 64) : null;
}

export function loginKeys(email: string, ip: string | null): Key[] {
  const keys: Key[] = [{ kind: "email", value: email.toLowerCase() }];
  if (ip) keys.push({ kind: "ip", value: ip });
  return keys;
}

const id = (k: Key) => `${k.kind}:${k.value}`;

/** Minutes left on the longest active lock, or 0 when sign-in is allowed. */
export async function lockedMinutes(keys: Key[]) {
  const now = new Date();
  const rows = await db
    .select({ until: loginAttempts.lockedUntil })
    .from(loginAttempts)
    .where(and(inArray(loginAttempts.key, keys.map(id)), gt(loginAttempts.lockedUntil, now)));
  const until = Math.max(0, ...rows.map((r) => r.until!.getTime()));
  return until ? Math.ceil((until - now.getTime()) / 60_000) : 0;
}

/** Counts one failure per key; returns true if this failure locked any of them. */
export async function recordFailure(keys: Key[]) {
  let locked = false;
  for (const k of keys) {
    const limit = LIMITS[k.kind];
    const [row] = await db
      .insert(loginAttempts)
      .values({ key: id(k), failures: 1, windowStart: new Date(), lockedUntil: limit <= 1 ? sql`now() + make_interval(mins => ${LOCK_MINUTES})` : null })
      .onConflictDoUpdate({
        target: loginAttempts.key,
        // A new window starts once the old one has passed; the lock is set when the limit is reached.
        set: {
          failures: sql`case when ${loginAttempts.windowStart} < now() - make_interval(mins => ${WINDOW_MINUTES}) then 1 else ${loginAttempts.failures} + 1 end`,
          windowStart: sql`case when ${loginAttempts.windowStart} < now() - make_interval(mins => ${WINDOW_MINUTES}) then now() else ${loginAttempts.windowStart} end`,
          lockedUntil: sql`case when (case when ${loginAttempts.windowStart} < now() - make_interval(mins => ${WINDOW_MINUTES}) then 1 else ${loginAttempts.failures} + 1 end) >= ${limit} then now() + make_interval(mins => ${LOCK_MINUTES}) else ${loginAttempts.lockedUntil} end`,
        },
      })
      .returning({ failures: loginAttempts.failures });
    if (row && row.failures === limit) {
      locked = true;
      await db.insert(auditLog).values({ action: "login.locked", entity: "login", entityId: id(k), detail: { failures: row.failures, minutes: LOCK_MINUTES } });
    }
  }
  return locked;
}

/** A successful sign-in clears the account's counter (the IP counter keeps running). */
export async function clearFailures(email: string) {
  await db.delete(loginAttempts).where(inArray(loginAttempts.key, [id({ kind: "email", value: email.toLowerCase() })]));
}

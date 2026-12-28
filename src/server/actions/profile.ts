"use server";

import { revalidatePath } from "next/cache";
import { RedirectType, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { LEAVE_REASONS, PATREL_OFF } from "@/lib/domain";
import bcrypt from "bcryptjs";
import { signIn } from "@/auth";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { clearFailures, lockedMinutes, loginKeys, recordFailure } from "@/server/login-limit";
import { actionUser, getCurrentUser } from "@/server/session";

const { users, userLeaves, appSettings } = schema;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function me() {
  const u = await getCurrentUser();
  if (!u) throw new Error("signed out");
  return u;
}

const passwordSchema = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(8).max(200),
});

/**
 * The signed-in user changes their own password. Wrong current passwords count toward the login lock.
 * A new password ends every session, so this browser is signed in again with it; the others are not.
 * Goes back to the profile with ?pw=: a redirect is the first thing that reads the new session cookie.
 */
export async function changePasswordAction(current: string, next: string): Promise<ActionResult> {
  const res = await guarded(async () => {
    const u = await me();
    const parsed = passwordSchema.safeParse({ current, next });
    if (!parsed.success) return fail("profile.pwErrShort");
    const v = parsed.data;
    if (v.next === v.current) return fail("profile.pwErrSame");
    const [row] = await db.select({ email: users.email, hash: users.passwordHash }).from(users).where(eq(users.id, u.id));
    if (!row) return fail("common.forbidden");
    const keys = loginKeys(row.email, null);
    if (await lockedMinutes(keys)) return fail("login.locked");
    if (!(await bcrypt.compare(v.current, row.hash))) {
      return fail((await recordFailure(keys)) ? "login.locked" : "profile.pwErrCurrent");
    }
    await db.update(users).set({ passwordHash: await bcrypt.hash(v.next, 10) }).where(eq(users.id, u.id));
    await clearFailures(row.email);
    await audit(u, "password.change", "user", u.id);
    // The password is saved by now: when signing in again fails (this IP is locked), the login page follows.
    await signIn("credentials", { email: row.email, password: v.next, redirect: false }).catch(() => null);
    return { ok: true };
  });
  if (!res.ok) return res;
  redirect(`/profile?pw=${Date.now()}`, RedirectType.replace);
}

function touch() {
  revalidatePath("/profile");
  revalidatePath("/complaints/new");
}

export async function setWeeklyOffAction(days: number[]): Promise<ActionResult> {
  return guarded(async () => {
    const u = await me();
    const [row] = await db.select({ team: users.team }).from(users).where(eq(users.id, u.id));
    const v = [...new Set(z.array(z.number().int().min(0).max(6)).max(7).parse(days))].filter((d) => !(row?.team === "patrel" && PATREL_OFF.includes(d))).sort();
    await db.update(users).set({ weeklyOff: v }).where(eq(users.id, u.id));
    touch();
    return { ok: true };
  });
}

export async function addLeaveAction(from: string, to: string, reason: string): Promise<ActionResult> {
  return guarded(async () => {
    const u = await me();
    const v = z.object({ from: day, to: day, reason: z.enum(LEAVE_REASONS) }).parse({ from, to: to || from, reason });
    if (v.to < v.from) return fail("profile.errRange");
    await db.insert(userLeaves).values({ userId: u.id, fromDate: v.from, toDate: v.to, reason: v.reason });
    touch();
    return { ok: true };
  });
}

export async function deleteLeaveAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const u = await me();
    await db.delete(userLeaves).where(and(eq(userLeaves.id, z.uuid().parse(id)), eq(userLeaves.userId, u.id)));
    touch();
    return { ok: true };
  });
}

/** Emergency contact for out-of-office warnings; set by whoever manages Patrel's Performance. */
export async function saveEmergencyAction(name: string, wa: string): Promise<ActionResult> {
  return guarded(async () => {
    await actionUser("perf", "E");
    const v = z.object({ name: z.string().trim().max(80), wa: z.string().trim().max(40) }).parse({ name, wa });
    if (!v.name || !v.wa) await db.delete(appSettings).where(eq(appSettings.key, "patrelEmergency"));
    else
      await db
        .insert(appSettings)
        .values({ key: "patrelEmergency", value: v })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: v } });
    touch();
    revalidatePath("/", "layout");
    return { ok: true };
  });
}

"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { LEAVE_REASONS, PATREL_OFF } from "@/lib/domain";
import { fail, guarded, type ActionResult } from "@/server/guard";
import { actionUser, getCurrentUser } from "@/server/session";

const { users, userLeaves, appSettings } = schema;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function me() {
  const u = await getCurrentUser();
  if (!u) throw new Error("signed out");
  return u;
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

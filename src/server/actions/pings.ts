"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { can } from "@/lib/rbac";
import { gchatEnabled, sendChatPing } from "@/server/gchat";
import { guarded } from "@/server/guard";
import { getCurrentUser, withVisibility } from "@/server/session";

const { users, roles, notifications, complaints } = schema;

export type PingPerson = { id: string; name: string; roleName: string };
export type PingCase = { code: string; summary: string };
export type PingOptions = { people: PingPerson[]; quick: string[]; cases: PingCase[]; /** Pings are also posted to Google Chat. */ gchat: boolean };

/** The row scrolls sideways, so it can hold more than fits. */
const QUICK = 12;

/**
 * What the "Ping someone" dialog needs, loaded when it is first opened (not on every page):
 * everyone who can be pinged, the quick picks (people you pinged or who pinged you most
 * recently, then the Patrel team) and, for people who may work on cases, their open cases.
 */
export async function pingOptionsAction(): Promise<PingOptions | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const people = await db
    .select({ id: users.id, name: users.name, roleName: roles.name, team: users.team })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.active, true), ne(users.id, user.id)))
    .orderBy(asc(users.name));
  const ids = new Set(people.map((p) => p.id));

  const recent = await db
    .select({ userId: notifications.userId, actorId: notifications.actorId })
    .from(notifications)
    .where(
      and(
        inArray(notifications.kind, ["ping", "callout"]),
        or(eq(notifications.userId, user.id), eq(notifications.actorId, user.id)),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(60);
  const quick: string[] = [];
  const add = (id: string | null) => {
    if (id && id !== user.id && ids.has(id) && !quick.includes(id) && quick.length < QUICK) quick.push(id);
  };
  for (const r of recent) add(r.userId === user.id ? r.actorId : r.userId);
  for (const p of people) if (p.team === "patrel") add(p.id);
  for (const p of people) add(p.id);

  const cases = can(user.role.permissions, "caseMembers", "E")
    ? await db
        .select({ code: complaints.code, summary: complaints.summary })
        .from(complaints)
        .where(withVisibility(user, "case", eq(complaints.status, "open")))
        .orderBy(desc(complaints.updatedAt))
        .limit(300)
    : [];

  return {
    people: people.map(({ id, name, roleName }) => ({ id, name, roleName })),
    quick,
    cases: cases.filter((c): c is PingCase => Boolean(c.code)),
    gchat: await gchatEnabled(),
  };
}

const pingSchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(20),
  note: z.string().trim().min(1).max(1000),
});

/** A ping that is not about a case: a message in the person's Pings (and Google Chat). */
export async function pingSomeoneAction(userIds: string[], note: string): Promise<{ ok: true; names: string[] } | { ok: false; error: string }> {
  return guarded(() => pingSomeone(userIds, note));
}

async function pingSomeone(userIds: string[], note: string): Promise<{ ok: true; names: string[] } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "common.forbidden" };
  const v = pingSchema.safeParse({ userIds, note });
  if (!v.success) return { ok: false, error: v.error.issues.some((i) => i.path[0] === "note") ? "ping.noteRequired" : "common.forbidden" };
  const targets = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(inArray(users.id, v.data.userIds), eq(users.active, true), ne(users.id, user.id)));
  if (!targets.length) return { ok: false, error: "common.forbidden" };
  await db.insert(notifications).values(targets.map((x) => ({ userId: x.id, kind: "ping" as const, actorId: user.id, note: v.data.note })));
  after(() => sendChatPing({ actorName: user.name, targetIds: targets.map((x) => x.id), note: v.data.note }));
  revalidatePath("/", "layout");
  return { ok: true, names: targets.map((x) => x.name) };
}

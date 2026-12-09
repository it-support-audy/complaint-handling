import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

const { complaints, complaintMembers, users, slaReminders, notifications } = schema;

export const REMINDER_KINDS = ["solSoon", "solLate", "resSoon", "resLate", "cbLate"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

/** Which reminders an open case is due for at `now`. Each kind is sent at most once per case. */
export function dueReminders(
  c: { solutionDueAt: Date; solutionSentAt: Date | null; resolveDueAt: Date; callbackDueAt: Date | null; stage: number },
  now: Date,
): ReminderKind[] {
  const out: ReminderKind[] = [];
  const soon = new Date(now.getTime() + DAY_MS);
  if (!c.solutionSentAt) {
    if (c.solutionDueAt < now) out.push("solLate");
    else if (c.solutionDueAt <= soon) out.push("solSoon");
  }
  if (c.resolveDueAt < now) out.push("resLate");
  else if (c.resolveDueAt <= soon) out.push("resSoon");
  if (c.callbackDueAt && c.callbackDueAt < now && c.stage === 0) out.push("cbLate");
  return out;
}

/**
 * Notifies the joined members (and owner) of open cases whose SLA is close or missed.
 * Run by Vercel Cron; safe to run more often because sent reminders are recorded.
 */
export async function sendSlaReminders(now = new Date()) {
  const open = await db
    .select({
      id: complaints.id,
      ownerId: complaints.ownerId,
      solutionDueAt: complaints.solutionDueAt,
      solutionSentAt: complaints.solutionSentAt,
      resolveDueAt: complaints.resolveDueAt,
      callbackDueAt: complaints.callbackDueAt,
      stage: complaints.stage,
    })
    .from(complaints)
    .where(
      and(
        eq(complaints.status, "open"),
        // Only cases with something due within a day (or already late); the rest is checked next run.
        sql`least(case when ${complaints.solutionSentAt} is null then ${complaints.solutionDueAt} end, ${complaints.resolveDueAt}, case when ${complaints.stage} = 0 then ${complaints.callbackDueAt} end) <= ${new Date(now.getTime() + DAY_MS)}`,
      ),
    );

  const wanted = open.flatMap((c) => dueReminders(c, now).map((kind) => ({ complaintId: c.id, kind })));
  if (!wanted.length) return { cases: 0, notifications: 0 };

  // Record first; only rows that were not there before are sent.
  const fresh = await db.insert(slaReminders).values(wanted).onConflictDoNothing().returning({ complaintId: slaReminders.complaintId, kind: slaReminders.kind });
  if (!fresh.length) return { cases: 0, notifications: 0 };

  const ids = [...new Set(fresh.map((f) => f.complaintId))];
  const members = await db
    .select({ complaintId: complaintMembers.complaintId, userId: complaintMembers.userId })
    .from(complaintMembers)
    .innerJoin(users, eq(users.id, complaintMembers.userId))
    .where(and(inArray(complaintMembers.complaintId, ids), eq(complaintMembers.pending, false), eq(users.active, true)));
  const owners = open.filter((c) => c.ownerId && ids.includes(c.id)).map((c) => ({ complaintId: c.id, userId: c.ownerId! }));

  const rows = fresh.flatMap((f) => {
    const people = new Set([...members, ...owners].filter((m) => m.complaintId === f.complaintId).map((m) => m.userId));
    return [...people].map((userId) => ({ userId, complaintId: f.complaintId, kind: "sla" as const, note: f.kind }));
  });
  if (rows.length) await db.insert(notifications).values(rows);
  return { cases: ids.length, notifications: rows.length };
}


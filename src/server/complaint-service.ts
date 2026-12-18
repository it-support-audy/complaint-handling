import { and, eq, inArray, like, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { slaDue, type Category, type Priority, type Severity, type Source } from "@/lib/domain";

const { complaints, complaintMembers, complaintPosts, stageLog, notifications, patients, branches, users, roles, userBranches } =
  schema;

export type NewComplaintInput = {
  source: Source;
  category: Category;
  severity: Severity;
  priority: Priority;
  summary: string;
  chronology: unknown | null;
  chronologyText: string;
  branchId: string;
  treatmentDate: string | null;
  patient: { id: string } | { name: string; phone: string | null; mrNumber: string | null; unidentified?: boolean };
  extraMemberIds: string[];
  createdById: string;
  /** Only the seed overrides this, to spread demo cases over time. */
  createdAt?: Date;
};

/** Users whose role auto-joins every case and whose data scope covers the branch. */
export async function autoJoinUserIds(branchId: string): Promise<string[]> {
  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) return [];
  const rows = await db
    .select({ id: users.id, scope: roles.scope, areaId: users.areaId })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(users.active, true), eq(roles.autoJoin, true)));
  const branchScoped = rows.filter((r) => r.scope === "branch").map((r) => r.id);
  const inBranch = branchScoped.length
    ? await db
        .select({ userId: userBranches.userId })
        .from(userBranches)
        .where(and(eq(userBranches.branchId, branchId), inArray(userBranches.userId, branchScoped)))
    : [];
  const inBranchSet = new Set(inBranch.map((r) => r.userId));
  return rows
    .filter(
      (r) =>
        r.scope === "all" ||
        (r.scope === "area" && r.areaId && r.areaId === branch.areaId) ||
        (r.scope === "branch" && inBranchSet.has(r.id)),
    )
    .map((r) => r.id);
}

export async function createComplaintRecord(input: NewComplaintInput) {
  const now = input.createdAt ?? new Date();
  const due = slaDue(input.severity, now);
  const autoIds = await autoJoinUserIds(input.branchId);
  const [branch] = await db.select().from(branches).where(eq(branches.id, input.branchId));

  return db.transaction(async (tx) => {
    // Case numbers run 0001, 0002… per year. The lock makes concurrent creates queue up
    // instead of picking the same number (the serial column can skip values, so it is not used).
    await tx.execute(sql`select pg_advisory_xact_lock(7260001)`);
    const prefix = `CMP-${String(now.getFullYear()).slice(2)}-`;
    const [{ last }] = await tx
      .select({ last: sql<number>`coalesce(max(substring(${complaints.code} from 8)::int), 0)::int` })
      .from(complaints)
      .where(like(complaints.code, `${prefix}%`));
    const code = `${prefix}${String(last + 1).padStart(4, "0")}`;

    let patientId: string;
    if ("id" in input.patient) {
      patientId = input.patient.id;
    } else {
      const [p] = await tx.insert(patients).values(input.patient).returning({ id: patients.id });
      patientId = p.id;
    }

    const ownerId = input.extraMemberIds[0] ?? branch?.picUserId ?? null;
    const [row] = await tx
      .insert(complaints)
      .values({
        source: input.source,
        category: input.category,
        severity: input.severity,
        priority: input.priority,
        summary: input.summary,
        chronology: input.chronology,
        chronologyText: input.chronologyText,
        patientId,
        branchId: input.branchId,
        treatmentDate: input.treatmentDate,
        ownerId,
        createdById: input.createdById,
        code,
        createdAt: now,
        updatedAt: now,
        ...due,
      })
      .returning({ id: complaints.id });

    const memberIds = new Map<string, boolean>(); // userId -> auto
    for (const id of autoIds) memberIds.set(id, true);
    for (const id of [input.createdById, ...input.extraMemberIds]) if (!memberIds.has(id)) memberIds.set(id, false);
    if (ownerId && !memberIds.has(ownerId)) memberIds.set(ownerId, false);

    await tx.insert(complaintMembers).values(
      [...memberIds].map(([userId, auto]) => ({
        complaintId: row.id,
        userId,
        auto,
        addedById: input.createdById,
        createdAt: now,
      })),
    );
    await tx.insert(stageLog).values({ complaintId: row.id, stage: 0, byUserId: input.createdById, createdAt: now });
    if (input.chronologyText.trim()) {
      await tx.insert(complaintPosts).values({
        complaintId: row.id,
        authorId: input.createdById,
        body: input.chronologyText.trim(),
        tag: "chronology",
        createdAt: now,
      });
    }
    const notify = [...memberIds.keys()].filter((id) => id !== input.createdById);
    if (notify.length) {
      await tx.insert(notifications).values(
        notify.map((userId) => ({
          userId,
          complaintId: row.id,
          kind: "assigned" as const,
          actorId: input.createdById,
          createdAt: now,
        })),
      );
    }
    /** notified: members told about the new case (everyone but the creator), e.g. for e-mail. */
    return { id: row.id, code, notified: notify };
  });
}

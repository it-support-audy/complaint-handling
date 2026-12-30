import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { slaDue, type Category, type Priority, type Severity, type Source } from "@/lib/domain";

const { complaints, complaintMembers, stageLog, notifications, patients, branches, users, roles, userBranches, auditLog, attachments } =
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

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Runs inside the create transaction: when it throws, the case is not created either. */
export type InTxHook = (tx: Tx, created: { id: string; code: string }) => Promise<void>;

/**
 * Users whose role auto-joins cases and who cover the branch: by data scope, except role Patrel,
 * which joins only the branches assigned to the user (Pengguna › Cabang), and roles Head of Patrel and
 * Asisten Manajer, which join only Hard/Special or Critical/High cases.
 */
export async function autoJoinUserIds(branchId: string, c: Pick<NewComplaintInput, "severity" | "priority">): Promise<string[]> {
  const [branch] = await db.select().from(branches).where(eq(branches.id, branchId));
  if (!branch) return [];
  const rows = await db
    .select({ id: users.id, scope: roles.scope, roleKey: roles.key, areaId: users.areaId })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(users.active, true), eq(roles.autoJoin, true)));
  const byBranch = (r: (typeof rows)[number]) => r.scope === "branch" || r.roleKey === "patrel";
  const branchScoped = rows.filter(byBranch).map((r) => r.id);
  const inBranch = branchScoped.length
    ? await db
        .select({ userId: userBranches.userId })
        .from(userBranches)
        .where(and(eq(userBranches.branchId, branchId), inArray(userBranches.userId, branchScoped)))
    : [];
  const inBranchSet = new Set(inBranch.map((r) => r.userId));
  const urgent = c.severity !== "mild" || c.priority === "critical" || c.priority === "high";
  const roleIds = rows
    .filter((r) => urgent || (r.roleKey !== "head" && r.roleKey !== "asman"))
    .filter(
      (r) =>
        byBranch(r) ? inBranchSet.has(r.id) : r.scope === "all" || (r.scope === "area" && r.areaId && r.areaId === branch.areaId),
    )
    .map((r) => r.id);
  // The SPV and Area Manager assigned to the branch always join its cases, whatever the severity.
  const assigned = [branch.spvUserId, branch.amUserId].filter((id): id is string => Boolean(id));
  const assignedActive = assigned.length
    ? (await db.select({ id: users.id }).from(users).where(and(inArray(users.id, assigned), eq(users.active, true)))).map((r) => r.id)
    : [];
  return [...new Set([...roleIds, ...assignedActive])];
}

export async function createComplaintRecord(input: NewComplaintInput, inTx?: InTxHook) {
  const now = input.createdAt ?? new Date();
  const due = slaDue(input.severity, now);
  const autoIds = await autoJoinUserIds(input.branchId, input);
  const [branch] = await db.select().from(branches).where(eq(branches.id, input.branchId));

  return db.transaction(async (tx) => {
    // Case numbers run 0001, 0002… per year. The lock makes concurrent creates queue up
    // instead of picking the same number (the serial column can skip values, so it is not used).
    await tx.execute(sql`select pg_advisory_xact_lock(7260001)`);
    const prefix = `CMP-${String(now.getFullYear()).slice(2)}-`;
    // Only regular numbers count: a case renumbered by hand in the database (say CMP-26-0007-A)
    // would otherwise make the cast fail, and with it every new case.
    const regular = `^${prefix}[0-9]{1,6}$`;
    const highest = { last: sql<number>`coalesce(max(substring(code from 8)::int), 0)::int` };
    const used = tx.select({ code: complaints.code }).from(complaints).where(sql`${complaints.code} ~ ${regular}`);
    // The number of a deleted case is not given out again: pings, chats and the audit log still name the old case.
    const deleted = tx
      .select({ code: auditLog.entityId })
      .from(auditLog)
      .where(and(eq(auditLog.entity, "complaint"), eq(auditLog.action, "delete"), sql`${auditLog.entityId} ~ ${regular}`));
    const [{ last }] = await tx.select(highest).from(used.unionAll(deleted).as("codes"));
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
    if (inTx) await inTx(tx, { id: row.id, code });
    /** notified: members told about the new case (everyone but the creator), e.g. for e-mail. */
    return { id: row.id, code, notified: notify };
  });
}

/**
 * Deletes a complaint for good, with everything that belongs to it (posts, files, compensations, closing
 * report, notifications; the database cascades). The patient goes too when this was their only complaint, as
 * no menu lists patients on their own. A review or survey answer behind the case stays and can be raised again.
 * Returns the ids of its files in Google Drive, which the caller removes there.
 */
export async function deleteComplaintRecord(id: string, byUserId: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    const files = await tx
      .select({ driveId: attachments.driveId })
      .from(attachments)
      .where(and(eq(attachments.complaintId, id), isNotNull(attachments.driveId)));
    const [c] = await tx.delete(complaints).where(eq(complaints.id, id)).returning();
    if (!c) return [];
    const [patient] = await tx
      .delete(patients)
      .where(and(eq(patients.id, c.patientId), sql`not exists (select 1 from ${complaints} where ${complaints.patientId} = ${c.patientId})`))
      .returning({ id: patients.id });
    await tx.insert(auditLog).values({
      userId: byUserId,
      action: "delete",
      entity: "complaint",
      entityId: c.code,
      // Enough to tell which case it was, without keeping the patient's details.
      detail: { summary: c.summary, status: c.status, severity: c.severity, source: c.source, branchId: c.branchId, createdAt: c.createdAt, closedAt: c.closedAt, patientDeleted: Boolean(patient) },
    });
    return files.map((f) => f.driveId!);
  });
}

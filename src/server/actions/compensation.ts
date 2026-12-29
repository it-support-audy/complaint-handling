"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { COMP_APPROVER_ROLE, COMP_HANDLER_ROLE, can, mayApprove } from "@/lib/rbac";
import { VOUCHER_TYPES } from "@/lib/domain";
import { guarded } from "@/server/guard";
import { getCurrentUser, withVisibility, type CurrentUser } from "@/server/session";

const { compensations, complaints, complaintMembers, complaintPosts, notifications, users, roles, branches } = schema;

type Result = { ok: true } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().int().min(0).max(1_000_000_000);

const requestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("refund"),
    invoiceNo: z.string().trim().min(1).max(60),
    refundAmount: money,
    depositAmount: money,
    reason: z.string().trim().min(5).max(2000),
    approverId: z.string().uuid(),
  }),
  z.object({
    type: z.literal("voucher"),
    voucherType: z.enum(VOUCHER_TYPES),
    voucherValue: money,
    validUntil: dateStr,
    reason: z.string().trim().min(5).max(2000),
    approverId: z.string().uuid(),
  }),
]);

const APPROVER_ROLES = Object.values(COMP_APPROVER_ROLE) as string[];

/** Everyone else who may approve a compensation (Area Manager, Head of Patrel, Management), for the picker. */
export async function compensationApproversAction(code: string): Promise<{ id: string; name: string; roleName: string; roleKey: string; suggested: boolean }[]> {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "caseComp", "E")) return [];
  const [c] = await db.select({ branchId: complaints.branchId }).from(complaints).where(withVisibility(user, "case", eq(complaints.code, String(code ?? "").slice(0, 20))));
  if (!c) return [];
  const rows = await db
    .select({ id: users.id, name: users.name, roleName: roles.name, roleKey: roles.key })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.active, true), ne(users.id, user.id), inArray(roles.key, APPROVER_ROLES)));
  const own = new Set((await approversFor("area", c.branchId)).map((a) => a.id));
  return rows
    .map((r) => ({ id: r.id, name: r.name, roleName: r.roleName, roleKey: r.roleKey, suggested: own.has(r.id) }))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name));
}
export type CompensationInput = z.input<typeof requestSchema>;

function touch(code: string | null) {
  revalidatePath("/", "layout");
  if (code) revalidatePath(`/complaints/${code}`);
}

/** Users holding the role for an approver level (Area Manager: the branch's AM first, else the area's). */
async function approversFor(level: keyof typeof COMP_APPROVER_ROLE, branchId: string) {
  const roleKey = COMP_APPROVER_ROLE[level];
  const rows = await db
    .select({ id: users.id, name: users.name, areaId: users.areaId })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(roles.key, roleKey), eq(users.active, true)));
  if (level !== "area") return rows;
  const [b] = await db.select({ am: branches.amUserId, areaId: branches.areaId }).from(branches).where(eq(branches.id, branchId));
  const own = rows.filter((r) => r.id === b?.am);
  return own.length ? own : rows.filter((r) => r.areaId && r.areaId === b?.areaId);
}

async function handlersFor(type: keyof typeof COMP_HANDLER_ROLE) {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(roles.key, COMP_HANDLER_ROLE[type]), eq(users.active, true)));
}

/** People taking part in the flow join the case so they can open it. */
async function addMembers(tx: Pick<typeof db, "insert">, complaintId: string, userIds: string[], by: string) {
  if (!userIds.length) return;
  await tx
    .insert(complaintMembers)
    .values(userIds.map((userId) => ({ complaintId, userId, addedById: by })))
    .onConflictDoUpdate({ target: [complaintMembers.complaintId, complaintMembers.userId], set: { pending: false } });
}

async function caseOf(user: CurrentUser, complaintId: string) {
  const [c] = await db.select().from(complaints).where(withVisibility(user, "case", eq(complaints.id, complaintId)));
  return c ?? null;
}

export async function requestCompensationAction(code: string, input: CompensationInput): Promise<Result> {
  return guarded(() => requestCompensation(code, input));
}

async function requestCompensation(code: string, input: CompensationInput): Promise<Result> {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "caseComp", "E")) return fail("common.forbidden");
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return fail("comp.errForm");
  const v = parsed.data;
  const [c] = await db.select().from(complaints).where(withVisibility(user, "case", eq(complaints.code, code.slice(0, 20))));
  if (!c || c.status !== "open") return fail("common.forbidden");

  const total = v.type === "refund" ? v.refundAmount + v.depositAmount : v.voucherValue;
  if (v.type === "refund" && total <= 0) return fail("comp.errAmount");
  // The requester picks the approver by hand; it must be someone else whose level covers the amount.
  if (v.approverId === user.id) return fail("comp.errSelf");
  const [approver] = await db
    .select({ id: users.id, roleKey: roles.key })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.id, v.approverId), eq(users.active, true), inArray(roles.key, APPROVER_ROLES)));
  if (!approver) return fail("comp.errNoApprover");
  if (!mayApprove(approver.roleKey, total)) return fail("comp.errLevel");
  const level = Object.entries(COMP_APPROVER_ROLE).find(([, key]) => key === approver.roleKey)![0] as keyof typeof COMP_APPROVER_ROLE;
  const approvers = [approver];

  await db.transaction(async (tx) => {
    await tx.insert(compensations).values({
      complaintId: c.id,
      type: v.type,
      invoiceNo: v.type === "refund" ? v.invoiceNo : null,
      refundAmount: v.type === "refund" ? v.refundAmount : 0,
      depositAmount: v.type === "refund" ? v.depositAmount : 0,
      voucherType: v.type === "voucher" ? v.voucherType : null,
      voucherValue: v.type === "voucher" ? v.voucherValue : 0,
      validUntil: v.type === "voucher" ? v.validUntil : null,
      reason: v.reason,
      total,
      approver: level,
      approverUserId: approver.id,
      requestedById: user.id,
    });
    await addMembers(tx, c.id, approvers.map((a) => a.id), user.id);
    await tx.insert(notifications).values(approvers.map((a) => ({ userId: a.id, complaintId: c.id, kind: "approval" as const, actorId: user.id, note: v.reason.slice(0, 200) })));
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `comp:requested|${v.type}|${total}` });
  });
  touch(c.code);
  return { ok: true };
}

/** The chosen approver decides. Approving is checked again: the role may have changed, and older requests were never checked. */
export async function decideCompensationAction(id: string, approve: boolean, note: string): Promise<Result> {
  return guarded(() => decideCompensation(id, approve, note));
}

async function decideCompensation(id: string, approve: boolean, note: string): Promise<Result> {
  const user = await getCurrentUser();
  if (!user || !z.string().uuid().safeParse(id).success) return fail("common.forbidden");
  const [comp] = await db.select().from(compensations).where(eq(compensations.id, id));
  if (!comp || comp.status !== "pending") return fail("comp.errState");
  if (comp.approverUserId ? comp.approverUserId !== user.id : user.role.key !== COMP_APPROVER_ROLE[comp.approver]) return fail("comp.errNotApprover");
  if (approve && comp.requestedById === user.id) return fail("comp.errSelf");
  if (approve && !mayApprove(user.role.key, comp.total)) return fail("comp.errLevel");
  const c = await caseOf(user, comp.complaintId);
  if (!c) return fail("common.forbidden");
  const text = note.trim().slice(0, 1000);
  if (!approve && !text) return fail("comp.errNote");
  const handlers = approve ? await handlersFor(comp.type) : [];

  await db.transaction(async (tx) => {
    await tx
      .update(compensations)
      .set({ status: approve ? "approved" : "rejected", decidedById: user.id, decidedAt: new Date(), decisionNote: text || null })
      .where(eq(compensations.id, id));
    await tx.insert(notifications).values({ userId: comp.requestedById, complaintId: c.id, kind: "decision", actorId: user.id, note: text || null });
    if (handlers.length) {
      await addMembers(tx, c.id, handlers.map((h) => h.id), user.id);
      await tx.insert(notifications).values(handlers.map((h) => ({ userId: h.id, complaintId: c.id, kind: "ticket" as const, actorId: user.id, note: comp.reason.slice(0, 200) })));
    }
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `comp:${approve ? "approved" : "rejected"}|${comp.type}|${comp.total}` });
  });
  touch(c.code);
  return { ok: true };
}

/** Finance (refund / deposit) or Marketing (voucher) marks the approved request as processed. */
export async function finishCompensationAction(id: string): Promise<Result> {
  return guarded(() => finishCompensation(id));
}

async function finishCompensation(id: string): Promise<Result> {
  const user = await getCurrentUser();
  if (!user || !z.string().uuid().safeParse(id).success) return fail("common.forbidden");
  const [comp] = await db.select().from(compensations).where(eq(compensations.id, id));
  if (!comp || comp.status !== "approved") return fail("comp.errState");
  if (user.role.key !== COMP_HANDLER_ROLE[comp.type]) return fail("comp.errNotHandler");
  const c = await caseOf(user, comp.complaintId);
  if (!c) return fail("common.forbidden");
  await db.transaction(async (tx) => {
    await tx.update(compensations).set({ status: "done", handledById: user.id, doneAt: new Date() }).where(eq(compensations.id, id));
    await tx.insert(notifications).values({ userId: comp.requestedById, complaintId: c.id, kind: "decision", actorId: user.id, note: null });
    await tx.insert(complaintPosts).values({ complaintId: c.id, authorId: user.id, kind: "system", body: `comp:done|${comp.type}|${comp.total}` });
  });
  touch(c.code);
  return { ok: true };
}

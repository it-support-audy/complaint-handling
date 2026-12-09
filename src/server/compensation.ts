import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { COMP_APPROVER_ROLE, COMP_HANDLER_ROLE } from "@/lib/rbac";
import { withVisibility, type CurrentUser } from "@/server/session";

const { compensations, complaints } = schema;

/** Requests waiting for this user (approvals for approvers, tickets for Finance / Marketing). */
export async function compensationTodo(user: CurrentUser) {
  const levels = (Object.keys(COMP_APPROVER_ROLE) as (keyof typeof COMP_APPROVER_ROLE)[]).filter((l) => COMP_APPROVER_ROLE[l] === user.role.key);
  const types = (Object.keys(COMP_HANDLER_ROLE) as (keyof typeof COMP_HANDLER_ROLE)[]).filter((k) => COMP_HANDLER_ROLE[k] === user.role.key);
  if (!levels.length && !types.length) return [];
  const rows = await db
    .select({
      id: compensations.id,
      type: compensations.type,
      total: compensations.total,
      status: compensations.status,
      approver: compensations.approver,
      reason: compensations.reason,
      createdAt: compensations.createdAt,
      code: complaints.code,
      summary: complaints.summary,
      complaintId: complaints.id,
    })
    .from(compensations)
    .innerJoin(complaints, eq(complaints.id, compensations.complaintId))
    .where(inArray(compensations.status, ["pending", "approved"]));
  const mine = rows.filter((r) => (r.status === "pending" && levels.includes(r.approver)) || (r.status === "approved" && types.includes(r.type)));
  if (!mine.length) return [];
  // Only cases this user can open (Area Managers only their area, members, etc.).
  const visible = await db
    .select({ id: complaints.id })
    .from(complaints)
    .where(withVisibility(user, "case", inArray(complaints.id, mine.map((r) => r.complaintId))));
  const ok = new Set(visible.map((v) => v.id));
  return mine.filter((r) => ok.has(r.complaintId));
}

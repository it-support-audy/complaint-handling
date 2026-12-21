import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { dayKey, dayStart, dayInWindow, shiftDay, type InsightWindow } from "@/lib/period";
import { visibleComplaints, type CurrentUser } from "./session";

const { compensations, complaints, patients, branches, users } = schema;

/** Refund and voucher requests raised in the period on cases the user may see. */
export async function compensationRows(user: CurrentUser, win: InsightWindow, branchIds: string[]) {
  if (!branchIds.length) return [];
  const from = dayStart(win.from);
  const to = dayStart(shiftDay(win.to, 1));
  const handler = alias(users, "handler");
  const rows = await db
    .select({
      id: compensations.id,
      code: complaints.code,
      createdAt: compensations.createdAt,
      patient: patients.name,
      branch: branches.name,
      type: compensations.type,
      voucherType: compensations.voucherType,
      validUntil: compensations.validUntil,
      total: compensations.total,
      approver: compensations.approver,
      status: compensations.status,
      handler: handler.name,
    })
    .from(compensations)
    .innerJoin(complaints, eq(complaints.id, compensations.complaintId))
    .innerJoin(patients, eq(patients.id, complaints.patientId))
    .innerJoin(branches, eq(branches.id, complaints.branchId))
    .leftJoin(handler, eq(handler.id, compensations.handledById))
    .where(and(visibleComplaints(user, "dash"), inArray(complaints.branchId, branchIds), gte(compensations.createdAt, from), lt(compensations.createdAt, to)))
    .orderBy(desc(compensations.createdAt));
  return rows.filter((r) => dayInWindow(win, dayKey(r.createdAt)));
}

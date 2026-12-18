import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { monthRange } from "@/lib/period";
import { visibleComplaints, type CurrentUser } from "./session";

const { compensations, complaints, patients, branches, users } = schema;

/** Refund and voucher requests raised in the month on cases the user may see. */
/** Refund / voucher requests of one month, or of a [first, last] month range. */
export async function compensationRows(user: CurrentUser, month: string | [string, string], branchIds: string[]) {
  if (!branchIds.length) return [];
  const [a, b] = typeof month === "string" ? [month, month] : month;
  const from = monthRange(a)[0];
  const to = monthRange(b)[1];
  const handler = alias(users, "handler");
  return db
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
}

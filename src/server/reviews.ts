import { and, desc, eq, getTableColumns, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { inWindow, type DateWindow } from "./window";

const { googleReviews, branches, complaints } = schema;

/** Reviews within the date filter, newest first. */
export async function reviewRows(win: DateWindow, branchIds: string[]) {
  if (!branchIds.length) return [];
  return db
    .select({ ...getTableColumns(googleReviews), branchName: branches.name, mapsUrl: branches.mapsUrl, complaintCode: complaints.code })
    .from(googleReviews)
    .innerJoin(branches, eq(branches.id, googleReviews.branchId))
    .leftJoin(complaints, eq(complaints.id, googleReviews.complaintId))
    .where(and(inArray(googleReviews.branchId, branchIds), inWindow(googleReviews.reviewedAt, win)))
    .orderBy(desc(googleReviews.reviewedAt));
}

import { and, desc, eq, getTableColumns, gte, inArray, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthRange } from "@/lib/period";

const { googleReviews, branches, complaints } = schema;

export async function reviewRows(month: string, branchIds: string[]) {
  if (!branchIds.length) return [];
  const [from, to] = monthRange(month);
  return db
    .select({ ...getTableColumns(googleReviews), branchName: branches.name, mapsUrl: branches.mapsUrl, complaintCode: complaints.code })
    .from(googleReviews)
    .innerJoin(branches, eq(branches.id, googleReviews.branchId))
    .leftJoin(complaints, eq(complaints.id, googleReviews.complaintId))
    .where(and(inArray(googleReviews.branchId, branchIds), gte(googleReviews.reviewedAt, from), lt(googleReviews.reviewedAt, to)))
    .orderBy(desc(googleReviews.reviewedAt));
}

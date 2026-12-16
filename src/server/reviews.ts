import { and, desc, eq, getTableColumns, gte, inArray, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthKey, monthRange } from "@/lib/period";

const { googleReviews, branches, complaints } = schema;

/** Reviews of one month, or of several months (YYYY-MM keys, sorted). */
export async function reviewRows(month: string | string[], branchIds: string[]) {
  const keys = typeof month === "string" ? [month] : month;
  if (!branchIds.length || !keys.length) return [];
  const [from] = monthRange(keys[0]);
  const [, to] = monthRange(keys[keys.length - 1]);
  const rows = await db
    .select({ ...getTableColumns(googleReviews), branchName: branches.name, mapsUrl: branches.mapsUrl, complaintCode: complaints.code })
    .from(googleReviews)
    .innerJoin(branches, eq(branches.id, googleReviews.branchId))
    .leftJoin(complaints, eq(complaints.id, googleReviews.complaintId))
    .where(and(inArray(googleReviews.branchId, branchIds), gte(googleReviews.reviewedAt, from), lt(googleReviews.reviewedAt, to)))
    .orderBy(desc(googleReviews.reviewedAt));
  return keys.length > 1 ? rows.filter((r) => keys.includes(monthKey(r.reviewedAt))) : rows;
}

import { and, eq, getTableColumns, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthKey, monthRange } from "@/lib/period";

const { surveyResponses, googleReviews, branches, complaints } = schema;

export async function surveyRows(month: string | string[], branchIds: string[]) {
  const keys = typeof month === "string" ? [month] : month;
  if (!branchIds.length || !keys.length) return [];
  return db
    .select({ ...getTableColumns(surveyResponses), complaintCode: complaints.code })
    .from(surveyResponses)
    .leftJoin(complaints, eq(complaints.id, surveyResponses.complaintId))
    .where(and(inArray(surveyResponses.month, keys), inArray(surveyResponses.branchId, branchIds)))
    .orderBy(surveyResponses.submittedAt);
}

/** Names praised in survey answers (tag apresiasi) and Google Reviews (acknowledged), top first. */
export async function mostMentioned(month: string | string[], branchIds: string[], limit = 8) {
  const keys = typeof month === "string" ? [month] : month;
  if (!branchIds.length || !keys.length) return [];
  const from = monthRange(keys[0])[0];
  const to = monthRange(keys[keys.length - 1])[1];
  const [sv, gr] = await Promise.all([
    db
      .select({ name: surveyResponses.mentionedName, branch: branches.name })
      .from(surveyResponses)
      .innerJoin(branches, eq(branches.id, surveyResponses.branchId))
      .where(and(inArray(surveyResponses.month, keys), inArray(surveyResponses.branchId, branchIds), isNotNull(surveyResponses.mentionedName))),
    db
      .select({ name: googleReviews.ackMention, branch: branches.name, at: googleReviews.reviewedAt, role: googleReviews.ackRole })
      .from(googleReviews)
      .innerJoin(branches, eq(branches.id, googleReviews.branchId))
      .where(and(gte(googleReviews.reviewedAt, from), lt(googleReviews.reviewedAt, to), inArray(googleReviews.branchId, branchIds), isNotNull(googleReviews.ackMention))),
  ]);
  const map = new Map<string, { name: string; branch: string; gr: number; sv: number }>();
  const add = (name: string | null, branch: string, k: "gr" | "sv") => {
    const n = name?.trim();
    if (!n) return;
    const key = n.toLowerCase();
    const cur = map.get(key) ?? { name: n, branch, gr: 0, sv: 0 };
    cur[k]++;
    map.set(key, cur);
  };
  sv.forEach((r) => add(r.name, r.branch, "sv"));
  gr.filter((r) => keys.length === 1 || keys.includes(monthKey(r.at))).forEach((r) => add(r.name, r.branch, "gr"));
  return [...map.values()].sort((a, b) => b.gr + b.sv - (a.gr + a.sv)).slice(0, limit);
}

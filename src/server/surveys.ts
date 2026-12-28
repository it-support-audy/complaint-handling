import { and, eq, getTableColumns, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { surveyInWindow, type InsightWindow } from "@/lib/period";
import { inWindow } from "./window";

const { surveyResponses, googleReviews, branches, complaints } = schema;

/** Dentist the patient was treated by; a chosen doctor decides the specialist. */
export type SurveyDoctor = { doctor?: string; spec?: string };
const byDoctor = (f: SurveyDoctor) =>
  f.doctor ? eq(sql`lower(${surveyResponses.doctorName})`, f.doctor.toLowerCase()) : f.spec ? eq(surveyResponses.specialist, f.spec) : undefined;

/** Survey answers within the date filter, oldest first. */
export async function surveyRows(win: InsightWindow, branchIds: string[], f: SurveyDoctor = {}) {
  if (!branchIds.length) return [];
  const rows = await db
    .select({ ...getTableColumns(surveyResponses), complaintCode: complaints.code })
    .from(surveyResponses)
    .leftJoin(complaints, eq(complaints.id, surveyResponses.complaintId))
    .where(and(inArray(surveyResponses.month, win.keys), inArray(surveyResponses.branchId, branchIds), byDoctor(f)))
    .orderBy(surveyResponses.submittedAt);
  return rows.filter((r) => surveyInWindow(win, { month: r.month, at: r.submittedAt }));
}

/** Doctors named in the answers of these months, once each whatever the capitals. */
export async function surveyDoctors(win: InsightWindow, branchIds: string[]) {
  if (!branchIds.length) return [];
  const rows = await db
    .selectDistinct({ name: surveyResponses.doctorName })
    .from(surveyResponses)
    .where(and(inArray(surveyResponses.month, win.keys), inArray(surveyResponses.branchId, branchIds), isNotNull(surveyResponses.doctorName)))
    .orderBy(surveyResponses.doctorName);
  return [...new Map(rows.filter((r) => r.name?.trim()).map((r) => [r.name!.toLowerCase(), r.name!])).values()];
}

/**
 * Names praised in survey answers (tag apresiasi) and Google Reviews (acknowledged), top first.
 * Google Reviews do not say who the doctor was, so with a doctor filter only survey answers count.
 */
export async function mostMentioned(win: InsightWindow, branchIds: string[], limit = 8, f: SurveyDoctor = {}) {
  if (!branchIds.length) return [];
  const [sv, gr] = await Promise.all([
    db
      .select({ name: surveyResponses.mentionedName, branch: branches.name, month: surveyResponses.month, at: surveyResponses.submittedAt })
      .from(surveyResponses)
      .innerJoin(branches, eq(branches.id, surveyResponses.branchId))
      .where(and(inArray(surveyResponses.month, win.keys), inArray(surveyResponses.branchId, branchIds), isNotNull(surveyResponses.mentionedName), byDoctor(f))),
    f.doctor || f.spec
      ? []
      : db
          .select({ name: googleReviews.ackMention, branch: branches.name })
          .from(googleReviews)
          .innerJoin(branches, eq(branches.id, googleReviews.branchId))
          .where(and(inWindow(googleReviews.reviewedAt, win), inArray(googleReviews.branchId, branchIds), isNotNull(googleReviews.ackMention))),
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
  sv.filter((r) => surveyInWindow(win, r)).forEach((r) => add(r.name, r.branch, "sv"));
  gr.forEach((r) => add(r.name, r.branch, "gr"));
  return [...map.values()].sort((a, b) => b.gr + b.sv - (a.gr + a.sv)).slice(0, limit);
}

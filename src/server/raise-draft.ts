import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import type { Category, Priority, Severity, Source } from "@/lib/domain";
import { can } from "@/lib/rbac";
import { SURVEY_LOW } from "@/lib/survey";
import { branchesForUser } from "@/server/queries";
import type { CurrentUser } from "@/server/session";

const { surveyResponses, googleReviews } = schema;

/** What "Log a complaint" starts with when a survey answer or Google review is raised as a complaint. */
export type LogDraft = {
  origin: { kind: "survey" | "review"; id: string };
  /** Shown above the form: where the complaint comes from. */
  label: string;
  source: Source;
  category: Category;
  severity: Severity;
  priority: Priority;
  summary: string;
  chronologyText: string;
  branchId: string;
  patient: { mode: "new" | "unidentified"; name: string; phone: string };
};

/** Reads `?from=survey:<id>` / `?from=review:<id>`; null when it is missing, raised already or not the user's. */
export async function raiseDraft(user: CurrentUser, from: string | undefined): Promise<LogDraft | null> {
  const m = /^(survey|review):(.+)$/.exec(from ?? "");
  const id = m ? z.uuid().safeParse(m[2]) : null;
  if (!m || !id?.success) return null;
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  if (!allowed.length) return null;
  const { t } = await getI18n();

  if (m[1] === "survey") {
    if (!can(user.role.permissions, "surveyAnswers", "E")) return null;
    const [r] = await db
      .select()
      .from(surveyResponses)
      .where(and(eq(surveyResponses.id, id.data), inArray(surveyResponses.branchId, allowed), isNull(surveyResponses.complaintId)));
    if (!r) return null;
    const low = Object.entries(r.scores).filter(([, n]) => n <= SURVEY_LOW);
    const unitText = low.map(([u, n]) => `${t(`survey.unit.${u}`)} ${n}`).join(", ");
    const clinical = low.some(([u]) => u === "dentist" || u === "nurse" || u === "result");
    return {
      origin: { kind: "survey", id: r.id },
      label: t("log.fromSurvey", { date: r.submittedAt.toISOString().slice(0, 10) }),
      source: "other",
      category: clinical ? "clinical" : "ops",
      severity: "mild",
      priority: "medium",
      summary: (r.comment?.split("\n")[0] || (unitText ? `${t("survey.k2")}: ${unitText}` : t("survey.title"))).slice(0, 140),
      chronologyText: [
        `${t("survey.title")} ${r.month}${unitText ? ` · ${t("survey.k2")}: ${unitText}` : ""}`,
        r.doctorName ? `${t("history.thDoctor")}: ${r.doctorName}` : "",
        r.comment ? `${t("survey.comment")}: ${r.comment}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      branchId: r.branchId,
      // The giveaway name / phone is the best lead to the patient; without it the patient is unidentified.
      patient: r.respondentName ? { mode: "new", name: r.respondentName, phone: r.respondentPhone ?? "" } : { mode: "unidentified", name: "", phone: r.respondentPhone ?? "" },
    };
  }

  if (!can(user.role.permissions, "reviewsList", "E")) return null;
  const [r] = await db
    .select()
    .from(googleReviews)
    .where(and(eq(googleReviews.id, id.data), inArray(googleReviews.branchId, allowed), isNull(googleReviews.complaintId)));
  if (!r) return null;
  return {
    origin: { kind: "review", id: r.id },
    label: t("log.fromReview", { author: r.author, stars: r.rating }),
    source: "gr",
    category: "ops",
    severity: r.rating <= 1 ? "hard" : "mild",
    priority: r.rating <= 2 ? "high" : "medium",
    summary: (r.text.split("\n")[0] || `Google Review ${r.rating}★`).slice(0, 140),
    chronologyText: `Google Review ${r.rating}★ · ${r.author}:\n${r.text}`,
    branchId: r.branchId,
    // A Google account name is rarely the patient's real name: start as unidentified.
    patient: { mode: "unidentified", name: r.author, phone: "" },
  };
}

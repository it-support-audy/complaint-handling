import type { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { insightWindow, windowLabel } from "@/lib/period";
import { readBranches } from "@/lib/branch-filter";
import { can, canSeePatrelScore } from "@/lib/rbac";
import { SURVEY_UNITS } from "@/lib/survey";
import { branchesForUser } from "@/server/queries";
import { getCurrentUser } from "@/server/session";
import { surveyRows } from "@/server/surveys";
import { xlsxResponse } from "@/server/xlsx";

/** Survey answers of the page's date, doctor and branch filter. Contacts and tags only for users who manage surveys. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "survey", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const win = insightWindow(sp);
  const picked = readBranches(sp, allowed).ids;
  const names = picked.length ? await db.select({ id: schema.branches.id, name: schema.branches.name, pic: schema.branches.picUserId }).from(schema.branches).where(inArray(schema.branches.id, picked)) : [];
  // "User handling" of the branch; ignored when nobody holds that id, as on the page.
  const ids = names.some((b) => b.pic && b.pic === sp.pic) ? names.filter((b) => b.pic === sp.pic).map((b) => b.id) : picked;
  const full = can(user.role.permissions, "surveyAnswers", "E");
  // Keep the Patient Relation score out of the export for roles that may not see it on the page.
  const unitKeys = SURVEY_UNITS.filter((u) => canSeePatrelScore(user.role.key) || u !== "patrel");
  const rows = await surveyRows(win, ids, { doctor: sp.doctor?.trim() || undefined, spec: sp.spec || undefined });
  const nameOf = new Map(names.map((b) => [b.id, b.name]));
  const header = [
    t("survey.when"),
    t("common.branch"),
    t("history.thDoctor"),
    t("history.thSpec"),
    ...unitKeys.map((u) => t(`survey.unit.${u}`)),
    t("survey.recommend"),
    t("survey.awareness"),
    t("survey.comment"),
    ...(full ? [t("survey.respName"), t("survey.respPhone"), t("survey.tag"), t("survey.aspect"), t("survey.mention"), t("survey.complaint")] : []),
  ];
  return xlsxResponse(
    `survei-${windowLabel(win)}.xlsx`,
    t("survey.title"),
    header,
    rows.map((r) => [
      r.submittedAt,
      nameOf.get(r.branchId),
      r.doctorName,
      r.specialist,
      ...unitKeys.map((u) => r.scores[u]),
      r.recommend,
      r.awareness,
      r.comment,
      ...(full ? [r.respondentName, r.respondentPhone, r.tag ? t(`survey.tags.${r.tag}`) : null, r.aspect, r.mentionedName, r.complaintCode] : []),
    ]),
  );
}

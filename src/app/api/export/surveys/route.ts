import type { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { pickMonth } from "@/lib/period";
import { can } from "@/lib/rbac";
import { SURVEY_UNITS } from "@/lib/survey";
import { branchesForUser } from "@/server/queries";
import { getCurrentUser } from "@/server/session";
import { surveyRows } from "@/server/surveys";
import { xlsxResponse } from "@/server/xlsx";

/** Survey answers of one month. Contacts and tags only for users who manage surveys. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "survey", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const month = pickMonth(sp.get("month"));
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const ids = allowed.includes(sp.get("branch") ?? "") ? [sp.get("branch")!] : allowed;
  const full = can(user.role.permissions, "survey", "E");
  const [rows, names] = await Promise.all([
    surveyRows(month, ids),
    ids.length ? db.select({ id: schema.branches.id, name: schema.branches.name }).from(schema.branches).where(inArray(schema.branches.id, ids)) : [],
  ]);
  const nameOf = new Map(names.map((b) => [b.id, b.name]));
  const header = [
    t("survey.when"),
    t("common.branch"),
    t("history.thDoctor"),
    t("history.thSpec"),
    ...SURVEY_UNITS.map((u) => t(`survey.unit.${u}`)),
    t("survey.recommend"),
    t("survey.awareness"),
    t("survey.comment"),
    ...(full ? [t("survey.respName"), t("survey.respPhone"), t("survey.tag"), t("survey.aspect"), t("survey.mention"), t("survey.complaint")] : []),
  ];
  return xlsxResponse(
    `survei-${month}.xlsx`,
    t("survey.title"),
    header,
    rows.map((r) => [
      r.submittedAt,
      nameOf.get(r.branchId),
      r.doctorName,
      r.specialist,
      ...SURVEY_UNITS.map((u) => r.scores[u]),
      r.recommend,
      r.awareness,
      r.comment,
      ...(full ? [r.respondentName, r.respondentPhone, r.tag ? t(`survey.tags.${r.tag}`) : null, r.aspect, r.mentionedName, r.complaintCode] : []),
    ]),
  );
}

import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { pickMonth } from "@/lib/period";
import { can } from "@/lib/rbac";
import { reviewStatus } from "@/lib/reviews";
import { branchesForUser } from "@/server/queries";
import { reviewRows } from "@/server/reviews";
import { getCurrentUser } from "@/server/session";
import { xlsxResponse } from "@/server/xlsx";

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "reviews", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const month = pickMonth(sp.get("month"));
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const ids = allowed.includes(sp.get("branch") ?? "") ? [sp.get("branch")!] : allowed;
  const rows = await reviewRows(month, ids);
  return xlsxResponse(
    `google-review-${month}.xlsx`,
    "Google Reviews",
    [t("reviews.date"), t("common.branch"), t("reviews.author"), t("reviews.stars"), t("reviews.text"), t("reviews.ownerReply"), t("common.status"), t("reviews.rcpName"), t("survey.mention"), "Unidentified", t("survey.complaint")],
    rows.map((r) => [
      r.reviewedAt,
      r.branchName,
      r.author,
      r.rating,
      r.text,
      r.reply,
      t(`reviews.st.${reviewStatus(r)}`),
      r.ackRcp,
      r.ackMention,
      r.unidentified ? t(`reviews.unid.${r.unidStatus}`) : null,
      r.complaintCode,
    ]),
  );
}

import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { GOOD_PER_BAD, reviewStatus } from "@/lib/reviews";
import { insightWindow, windowLabel } from "@/lib/period";
import { readBranches } from "@/lib/branch-filter";
import { branchesForUser } from "@/server/queries";
import { reviewRows } from "@/server/reviews";
import { getCurrentUser } from "@/server/session";
import { xlsxResponse } from "@/server/xlsx";

/** Reviews (or, with kind=target, the review-target monitoring table) for the page's date and branch filter. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  const card = request.nextUrl.searchParams.get("kind") === "target" ? "reviewsTarget" : "reviewsList";
  if (!user || !can(user.role.permissions, card, "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = Object.fromEntries(request.nextUrl.searchParams.entries());
  const branchList = await branchesForUser(user);
  const win = insightWindow(sp);
  const { ids } = readBranches(sp, branchList.map((b) => b.id));
  const rows = await reviewRows(win, ids);
  const period = windowLabel(win);

  if (sp.kind === "target") {
    const gbp = await db.select({ id: schema.branches.id, count: schema.branches.gbpReviewCount }).from(schema.branches).where(eq(schema.branches.active, true));
    const data = branchList
      .filter((b) => ids.includes(b.id))
      .map((b) => {
        const mine = rows.filter((r) => r.branchId === b.id);
        const good = mine.filter((r) => r.rating >= 4).length;
        const bad = mine.filter((r) => r.rating <= 3).length;
        const goal = bad * GOOD_PER_BAD;
        const avg = mine.length ? Math.round((mine.reduce((a, r) => a + r.rating, 0) / mine.length) * 10) / 10 : null;
        return [b.name, avg, gbp.find((g) => g.id === b.id)?.count ?? null, good, bad, goal, Math.max(0, goal - good)];
      });
    return xlsxResponse(`monitoring-target-review-${period}.xlsx`, t("reviews.tgtTitle"), [t("common.branch"), "Rating", t("reviews.cGbp"), t("reviews.cGood"), t("reviews.cBad"), t("reviews.cTarget"), t("reviews.cRemain")], data);
  }

  const stars = Number(sp.stars);
  const needle = (sp.q ?? "").trim().toLowerCase().slice(0, 100);
  const list = rows
    .filter((r) => ![1, 2, 3, 4, 5].includes(stars) || r.rating === stars)
    .filter((r) => !needle || [r.author, r.text, r.reply ?? "", r.branchName, r.ackMention ?? ""].some((x) => x.toLowerCase().includes(needle)));
  return xlsxResponse(
    `google-review-${period}.xlsx`,
    "Google Reviews",
    [t("reviews.date"), t("common.branch"), t("reviews.author"), t("reviews.stars"), t("reviews.text"), t("reviews.ownerReply"), t("common.status"), t("survey.mention"), t("reviews.roleLabel"), "Unidentified", t("survey.complaint")],
    list.map((r) => [
      r.reviewedAt,
      r.branchName,
      r.author,
      r.rating,
      r.text,
      r.reply,
      t(`reviews.st.${reviewStatus(r)}`),
      r.ackMention,
      r.ackRole ? t(`reviews.role.${r.ackRole}`) : null,
      r.unidentified ? t(`reviews.unid.${r.unidStatus}`) : null,
      r.complaintCode,
    ]),
  );
}

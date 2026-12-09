import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { pickMonth } from "@/lib/period";
import { can } from "@/lib/rbac";
import { compensationRows } from "@/server/insights";
import { branchesForUser } from "@/server/queries";
import { getCurrentUser } from "@/server/session";
import { xlsxResponse } from "@/server/xlsx";

/** Refund or voucher requests of one month (Insight). */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "insights", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const month = pickMonth(sp.get("month"));
  const type = sp.get("type") === "voucher" ? "voucher" : "refund";
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const ids = allowed.includes(sp.get("branch") ?? "") ? [sp.get("branch")!] : allowed;
  const rows = (await compensationRows(user, month, ids)).filter((r) => r.type === type);
  return xlsxResponse(
    `${type}-${month}.xlsx`,
    t(type === "refund" ? "insights.rfTitle" : "insights.vcTitle"),
    ["cId", "cDate", "cPatient", "cBranch", "cVoucher", "cAmt", "cAppr", "cValid", "cHandler", "cStatus"].map((k) => t(`insights.${k}`)),
    rows.map((r) => [
      r.code,
      r.createdAt,
      r.patient,
      r.branch,
      r.voucherType ? t(`comp.voucher.${r.voucherType}`) : null,
      r.total,
      t(`comp.appr.${r.approver}`),
      r.validUntil,
      r.handler,
      t(`comp.status.${r.status}`),
    ]),
  );
}

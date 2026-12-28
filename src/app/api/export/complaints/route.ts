import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { list } from "@/i18n/shared";
import { SOURCES } from "@/lib/domain";
import { can } from "@/lib/rbac";
import { dashboardWindow } from "@/lib/period";
import { readBranches } from "@/lib/branch-filter";
import { branchesForUser, fetchComplaints } from "@/server/queries";
import { getCurrentUser } from "@/server/session";
import { stamp, xlsxResponse } from "@/server/xlsx";

/** Dashboard export: the complaints the user sees on the dashboard, with the same filters. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "dash", "X")) return new Response("Forbidden", { status: 403 });
  const { t, dict } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const status = sp.get("status") === "closed" || sp.get("status") === "all" ? sp.get("status")! : "open";
  const branchList = await branchesForUser(user);
  const params = Object.fromEntries(sp);
  const ch = SOURCES.find((s) => s === sp.get("ch"));
  const rows = (
    await fetchComplaints(user, {
      mod: "dash",
      counted: true,
      status: status === "all" ? undefined : (status as "open" | "closed"),
      branchIds: readBranches(params, branchList.map((b) => b.id)).picked,
      win: dashboardWindow(params).limit,
    })
  ).filter((r) => !ch || r.source === ch);
  const stages = list(dict, "enums.stage");
  return xlsxResponse(
    `komplain-${stamp()}.xlsx`,
    t("export.complaints"),
    ["thCode", "thDate", "thComplaint", "thPatient", "thBranch", "thChannel", "thCategory", "thSev", "thPriority", "thStatus", "thStage", "thDoneDue", "thClosed", "thOwner", "thMembers", "thComments"].map((k) =>
      t(`export.${k}`),
    ),
    rows.map((r) => [
      r.code,
      r.createdAt,
      r.summary,
      r.patientName,
      r.branchName,
      t(`enums.source.${r.source}`),
      t(`enums.category.${r.category}`),
      t(`enums.severity.${r.severity}`),
      t(`enums.priority.${r.priority}`),
      r.status === "closed" ? t("enums.closed") : t("enums.ongoing"),
      r.status === "closed" ? t("enums.closed") : stages[r.stage],
      r.resolveDueAt,
      r.closedAt,
      r.ownerName,
      r.memberNames.join(", "),
      r.postCount,
    ]),
  );
}

import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { list } from "@/i18n/shared";
import { SOURCES } from "@/lib/domain";
import { can } from "@/lib/rbac";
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
  const month = /^\d{4}-\d{2}$/.test(sp.get("month") ?? "") ? sp.get("month")! : null;
  const branchList = await branchesForUser(user);
  const branchId = branchList.some((b) => b.id === sp.get("branch")) ? sp.get("branch")! : undefined;
  const ch = SOURCES.find((s) => s === sp.get("ch"));
  let from: Date | undefined, to: Date | undefined;
  if (month) {
    const [y, m] = month.split("-").map(Number);
    from = new Date(`${y}-${String(m).padStart(2, "0")}-01T00:00:00+07:00`);
    to = new Date(m === 12 ? `${y + 1}-01-01T00:00:00+07:00` : `${y}-${String(m + 1).padStart(2, "0")}-01T00:00:00+07:00`);
  }
  const rows = (await fetchComplaints(user, { mod: "dash", status: status === "all" ? undefined : (status as "open" | "closed"), branchId, from, to })).filter(
    (r) => !ch || r.source === ch,
  );
  const stages = list(dict, "enums.stage");
  return xlsxResponse(
    `komplain-${stamp()}.xlsx`,
    t("export.complaints"),
    ["thCode", "thDate", "thComplaint", "thPatient", "thBranch", "thChannel", "thCategory", "thSev", "thPriority", "thStatus", "thStage", "thSolDue", "thSolSent", "thDoneDue", "thClosed", "thOwner", "thMembers", "thComments"].map((k) =>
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
      r.solutionDueAt,
      r.solutionSentAt,
      r.resolveDueAt,
      r.closedAt,
      r.ownerName,
      r.memberNames.join(", "),
      r.postCount,
    ]),
  );
}

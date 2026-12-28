import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { csvResponse } from "@/lib/csv";
import { can } from "@/lib/rbac";
import { fetchHistory, historyStatus, isUnobjective, readHistoryFilter } from "@/server/history";
import { getCurrentUser } from "@/server/session";
import { stamp, xlsxResponse } from "@/server/xlsx";

/** Complaint history export with the same filters as the page. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "history", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const f = readHistoryFilter(Object.fromEntries(sp));
  const rows = (await fetchHistory(user, f, { limit: 20_000, verified: true })).filter((r) => isUnobjective(r) === f.unobjective);
  const now = new Date();
  const header = ["thInput", "thId", "thTreatDate", "thSource", "thPatient", "thBranch", "thDoctor", "thSpec", "thType", "thClass", "thUnit", "thDomain", "thCat", "thTreatment", "thSev", "thStatus", "thScore", "thTrx", "thFeedback", "rSummary", "rChronology", "rSolution", "rRoot"].map((k) =>
    t(`history.${k}`),
  );
  const data = rows.map((r) => [
    r.createdAt,
    r.code,
    r.treatmentDate,
    t(`enums.source.${r.source}`),
    r.patientName,
    r.branchName,
    r.doctorName,
    r.specialist,
    t(`enums.category.${r.category}`),
    r.classification,
    r.unitName,
    r.domainLabel,
    r.categoryLabel,
    r.treatmentLabel,
    t(`enums.severity.${r.severity}`),
    t(`history.st.${historyStatus(r, now)}`),
    r.score,
    r.transactionValue,
    r.patientResponse === "pos" ? "Positive" : r.patientResponse === "neg" ? "Negative" : null,
    r.summary,
    r.finalChronology || r.chronologyText,
    r.solutionText,
    r.rootCause,
  ]);
  const name = `riwayat-komplain-${f.unobjective ? "unobjective-" : ""}${stamp()}`;
  if (sp.get("fmt") === "csv") return csvResponse(`${name}.csv`, [header, ...data.map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : v)))]);
  return xlsxResponse(`${name}.xlsx`, t("history.title"), header, data);
}

import type { NextRequest } from "next/server";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { monthLabel, pickMonth, shiftMonth } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { nps } from "@/lib/survey";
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
  const kind = sp.get("kind");
  const { surveyResponses, sopViolations, branches } = schema;
  const doctor = (sp.get("doctor") ?? "").trim().toLowerCase();

  if (kind === "soa" || kind === "nps") {
    const first = shiftMonth(month, -5);
    const rows = ids.length
      ? (
          await db
            .select({ month: surveyResponses.month, doctor: surveyResponses.doctorName, recommend: surveyResponses.recommend, awareness: surveyResponses.awareness })
            .from(surveyResponses)
            .where(and(inArray(surveyResponses.branchId, ids), gte(surveyResponses.month, kind === "nps" ? first : month), lte(surveyResponses.month, month)))
        ).filter((r) => !doctor || r.doctor?.toLowerCase() === doctor)
      : [];
    if (kind === "soa") {
      const m = new Map<string, number>();
      for (const r of rows) if (r.awareness) m.set(r.awareness, (m.get(r.awareness) ?? 0) + 1);
      const list = [...m].sort((a, b) => b[1] - a[1]);
      const total = list.reduce((a, x) => a + x[1], 0);
      return xlsxResponse(`source-of-awareness-${month}.xlsx`, "Source of Awareness", [t("insights.cSource"), t("insights.cResponses"), "%"], [
        ...list.map(([k, n]) => [k, n, total ? Math.round((n / total) * 1000) / 10 : 0]),
        ["Total", total, total ? 100 : 0],
      ]);
    }
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(first, i));
    return xlsxResponse(
      `nps-${month}.xlsx`,
      "NPS",
      [t("insights.cMonth"), "Promoter (9–10)", "Passive (7–8)", "Detractor (0–6)", "NPS"],
      months.map((mm) => {
        const v = rows.filter((r) => r.month === mm && r.recommend !== null).map((r) => r.recommend as number);
        return [monthLabel(mm, "id"), v.filter((x) => x >= 9).length, v.filter((x) => x >= 7 && x <= 8).length, v.filter((x) => x <= 6).length, nps(v)];
      }),
    );
  }

  if (kind === "sop") {
    const rows = ids.length
      ? await db
          .select({ month: sopViolations.month, doctor: sopViolations.doctorName, kind: sopViolations.kind, amount: sopViolations.amount, branch: branches.name })
          .from(sopViolations)
          .innerJoin(branches, eq(branches.id, sopViolations.branchId))
          .where(and(inArray(sopViolations.branchId, ids), eq(sopViolations.month, month)))
      : [];
    return xlsxResponse(
      `pelanggaran-sop-${month}.xlsx`,
      t("insights.sopTitle"),
      [t("insights.cMonth"), t("common.branch"), t("history.fDoctor"), t("perf.sType"), t("perf.sAmount")],
      rows.map((r) => [r.month, r.branch, r.doctor, t(`perf.sKinds.${SOP_KINDS[r.kind] ?? "other"}`), r.amount]),
    );
  }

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

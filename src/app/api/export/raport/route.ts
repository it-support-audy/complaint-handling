import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { raportWindow, windowLabel, windowMonths } from "@/lib/period";
import { readBranches } from "@/lib/branch-filter";
import { can } from "@/lib/rbac";
import { branchesForUser } from "@/server/queries";
import { raportPeriod } from "@/server/raport";
import { getCurrentUser } from "@/server/session";
import { xlsxResponse } from "@/server/xlsx";

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "raport", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const win = raportWindow(sp);
  const month = win.keys.length === 1 ? win.keys[0] : windowLabel(win);
  const rows = await raportPeriod(windowMonths(win), readBranches(sp, allowed).ids);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return xlsxResponse(
    `raport-clinic-${month}.xlsx`,
    "Raport Clinic",
    ["cBranch", "cTarget", "cLink", "cPat", "cCompl", "cPos", "cPosPct", "cHandling", "cLinkS", "cPosS", "cHandS", "cPsi", "cStd"].map((k) => t(`raport.${k}`)),
    rows.map((r) => [r.name, r.target, r.link === null ? null : r2(r.link), r.patients, r.complaints, r.positive, r2(r.pa * 100), r.handling === null ? 100 : r2(r.handling), r2(r.linkS), r2(r.posS), r2(r.handS), r2(r.psi), r.points]),
  );
}

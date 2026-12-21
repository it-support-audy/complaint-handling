import type { NextRequest } from "next/server";
import { getI18n } from "@/i18n/server";
import { monthKey, shiftMonth } from "@/lib/period";
import { parseSlicer } from "@/lib/slicer";
import { can } from "@/lib/rbac";
import { branchesForUser } from "@/server/queries";
import { raportPeriod } from "@/server/raport";
import { getCurrentUser } from "@/server/session";
import { xlsxResponse } from "@/server/xlsx";

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "raport", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const sp = request.nextUrl.searchParams;
  const allowed = (await branchesForUser(user)).map((b) => b.id);
  const sl = parseSlicer(Object.fromEntries(sp.entries()), allowed, shiftMonth(monthKey(), -1));
  const month = sl.keys.length === 1 ? sl.keys[0] : `${sl.keys[0]}_${sl.keys[sl.keys.length - 1]}`;
  const rows = await raportPeriod(sl.keys, sl.branchIds);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return xlsxResponse(
    `raport-clinic-${month}.xlsx`,
    "Raport Clinic",
    ["cBranch", "cTarget", "cLink", "cPat", "cPos", "cPosPct", "cHandling", "cLinkS", "cPosS", "cHandS", "cPsi", "cStd", "cCompl"].map((k) => t(`raport.${k}`)),
    rows.map((r) => [r.name, r.target, r.link === null ? null : r2(r.link), r.patients, r.positive, r2(r.pa * 100), r.handling === null ? 100 : r2(r.handling), r2(r.linkS), r2(r.posS), r2(r.handS), r2(r.psi), r.points, r.complaints]),
  );
}

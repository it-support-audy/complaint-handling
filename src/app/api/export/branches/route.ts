import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { getCurrentUser } from "@/server/session";
import { stamp, xlsxResponse } from "@/server/xlsx";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "branches", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const rows = await db.query.branches.findMany({
    with: { area: { columns: { name: true } }, pic: { columns: { name: true } }, spv: { columns: { name: true } }, am: { columns: { name: true } } },
    orderBy: asc(schema.branches.name),
  });
  return xlsxResponse(
    `cabang-${stamp()}.xlsx`,
    t("export.branches"),
    [t("export.thBranchCode"), t("common.name"), t("export.thCity"), t("export.thAddress"), t("users.fArea"), "PIC", "SPV", "Area Manager", t("common.status")],
    rows.map((b) => [b.code, b.name, b.city, b.address, b.area?.name, b.pic?.name, b.spv?.name, b.am?.name, b.active ? t("common.active") : t("common.inactive")]),
  );
}

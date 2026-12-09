import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { getCurrentUser } from "@/server/session";
import { stamp, xlsxResponse } from "@/server/xlsx";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "users", "X")) return new Response("Forbidden", { status: 403 });
  const { t } = await getI18n();
  const rows = await db.query.users.findMany({
    columns: { name: true, email: true, phone: true, team: true, active: true, leaveUntil: true, lastLoginAt: true, createdAt: true },
    with: { role: { columns: { name: true } }, area: { columns: { name: true } }, branches: { with: { branch: { columns: { name: true } } } } },
    orderBy: asc(schema.users.name),
  });
  return xlsxResponse(
    `pengguna-${stamp()}.xlsx`,
    t("export.users"),
    [t("common.name"), t("common.email"), t("common.phone"), t("common.role"), t("common.team"), t("users.fArea"), t("export.thBranches"), t("common.status"), t("users.fLeave"), t("export.thLastLogin"), t("export.thCreated")],
    rows.map((u) => [
      u.name,
      u.email,
      u.phone,
      u.role.name,
      t(`enums.team.${u.team}`),
      u.area?.name,
      u.branches.map((b) => b.branch.name).join(", "),
      u.active ? t("common.active") : t("common.inactive"),
      u.leaveUntil,
      u.lastLoginAt,
      u.createdAt,
    ]),
  );
}

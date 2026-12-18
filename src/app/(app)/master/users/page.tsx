import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { fmtDate } from "@/i18n/shared";
import { can } from "@/lib/rbac";
import { requirePermission } from "@/server/session";
import { UsersClient } from "./users-client";

export default async function UsersPage() {
  const me = await requirePermission("users");
  const { t, locale } = await getI18n();
  const [rows, roles, branches, areas] = await Promise.all([
    db.query.users.findMany({ with: { role: true, branches: true }, orderBy: asc(schema.users.name) }),
    db.select({ id: schema.roles.id, name: schema.roles.name, scope: schema.roles.scope }).from(schema.roles).orderBy(asc(schema.roles.name)),
    db.select({ id: schema.branches.id, name: schema.branches.name }).from(schema.branches).orderBy(asc(schema.branches.name)),
    db.select().from(schema.areas).orderBy(asc(schema.areas.name)),
  ]);
  const p = me.role.permissions;
  return (
    <>
      <PageHeader title={t("users.title")} sub={t("users.sub")}>
        <HeaderTools />
      </PageHeader>
      <UsersClient
        meId={me.id}
        perms={{ create: can(p, "users", "C"), edit: can(p, "users", "E"), remove: can(p, "users", "D"), export: can(p, "users", "X") }}
        roles={roles}
        branches={branches}
        areas={areas}
        users={rows.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone ?? "",
          gchatUserId: u.gchatUserId ?? "",
          roleId: u.roleId,
          roleName: u.role.name,
          team: u.team,
          areaId: u.areaId ?? "",
          branchIds: u.branches.map((b) => b.branchId),
          active: u.active,
          leaveUntil: u.leaveUntil ?? "",
          lastLogin: u.lastLoginAt ? fmtDate(u.lastLoginAt, locale, true) : "",
        }))}
      />
    </>
  );
}

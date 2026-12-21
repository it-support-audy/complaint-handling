import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can, DEFAULT_ROLES } from "@/lib/rbac";
import { getOpenOnlyAssigned, requirePermission } from "@/server/session";
import { RolesClient } from "./roles-client";

export default async function RolesPage() {
  const me = await requirePermission("roles");
  const { t } = await getI18n();
  const { roles, users } = schema;
  const rows = await db
    .select({
      id: roles.id,
      key: roles.key,
      name: roles.name,
      scope: roles.scope,
      autoJoin: roles.autoJoin,
      isSystem: roles.isSystem,
      permissions: roles.permissions,
      dataView: roles.dataView,
      seesAllOpen: roles.seesAllOpen,
      userCount: sql<number>`count(${users.id})::int`,
    })
    .from(roles)
    .leftJoin(users, eq(users.roleId, roles.id))
    .groupBy(roles.id)
    .orderBy(asc(roles.createdAt), asc(roles.name));
  const p = me.role.permissions;
  return (
    <>
      <PageHeader title={t("roles.title")} sub={t("roles.sub")} tools={<HeaderTools />} />
      <RolesClient policy={await getOpenOnlyAssigned()} roles={rows.map(({ key, ...r }) => ({ ...r, hasDefault: DEFAULT_ROLES.some((d) => d.key === key) }))} perms={{ create: can(p, "roles", "C"), edit: can(p, "roles", "E"), remove: can(p, "roles", "D"), policy: can(p, "rolesPolicy", "V"), policyEdit: can(p, "rolesPolicy", "E") }} />
    </>
  );
}

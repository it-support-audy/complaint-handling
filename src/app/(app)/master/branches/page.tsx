import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { activeUsers } from "@/server/queries";
import { requirePermission } from "@/server/session";
import { BranchesClient } from "./branches-client";

export default async function BranchesPage() {
  const me = await requirePermission("branches");
  const { t } = await getI18n();
  const { branches, areas, complaints } = schema;
  const [rows, areaRows, people, openRows] = await Promise.all([
    db.select().from(branches).orderBy(asc(branches.name)),
    db.select().from(areas).orderBy(asc(areas.name)),
    activeUsers(),
    db
      .select({ branchId: complaints.branchId, n: sql<number>`count(*)::int` })
      .from(complaints)
      .where(eq(complaints.status, "open"))
      .groupBy(complaints.branchId),
  ]);
  const openBy = new Map(openRows.map((r) => [r.branchId, r.n]));
  const p = me.role.permissions;
  return (
    <>
      <PageHeader title={t("branches.title")} sub={t("branches.sub")} tools={<HeaderTools />} />
      <BranchesClient
        perms={{ create: can(p, "branches", "C"), edit: can(p, "branches", "E"), remove: can(p, "branches", "D"), export: can(p, "branches", "X") }}
        areas={areaRows}
        people={people.map((u) => ({ id: u.id, name: u.name, roleName: u.roleName, roleKey: u.roleKey }))}
        branches={rows.map((b) => ({
          id: b.id,
          code: b.code,
          name: b.name,
          city: b.city ?? "",
          address: b.address ?? "",
          areaId: b.areaId ?? "",
          picUserId: b.picUserId ?? "",
          spvUserId: b.spvUserId ?? "",
          amUserId: b.amUserId ?? "",
          tier: b.tier ?? "",
          surveyTarget: b.surveyTarget,
          mapsUrl: b.mapsUrl ?? "",
          gbpReviewCount: b.gbpReviewCount,
          gbpRating: b.gbpRating,
          active: b.active,
          open: openBy.get(b.id) ?? 0,
        }))}
      />
    </>
  );
}

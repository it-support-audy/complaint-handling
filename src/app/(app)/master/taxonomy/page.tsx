import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { requirePermission } from "@/server/session";
import { TaxonomyClient } from "./taxonomy-client";

export default async function TaxonomyPage() {
  const me = await requirePermission("tax");
  const { t } = await getI18n();
  const [units, nodes] = await Promise.all([
    db.select().from(schema.taxonomyUnits).orderBy(asc(schema.taxonomyUnits.position)),
    db.select().from(schema.taxonomyNodes).orderBy(asc(schema.taxonomyNodes.level), asc(schema.taxonomyNodes.position)),
  ]);
  const p = me.role.permissions;
  return (
    <>
      <PageHeader title={t("tax.title")} sub={t("tax.sub")}>
        <HeaderTools />
      </PageHeader>
      <TaxonomyClient units={units} nodes={nodes} perms={{ create: can(p, "tax", "C"), edit: can(p, "tax", "E"), remove: can(p, "tax", "D") }} />
    </>
  );
}

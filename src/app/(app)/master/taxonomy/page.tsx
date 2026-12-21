import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { HeaderTools } from "@/components/header-tools";
import { NoCards, PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can, hasCards, type ModuleKey } from "@/lib/rbac";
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
  // null = the card is hidden for this role.
  const rights = (card: ModuleKey) => (can(p, card, "V") ? { create: can(p, card, "C"), edit: can(p, card, "E"), remove: can(p, card, "D") } : null);
  const unitPerms = rights("taxUnits");
  const treePerms = rights("taxTree");
  return (
    <>
      <PageHeader title={t("tax.title")} sub={t("tax.sub")} tools={<HeaderTools />} />
      {hasCards(p, "tax") ? (
        <TaxonomyClient units={unitPerms ? units : []} nodes={treePerms ? nodes : []} unitPerms={unitPerms} treePerms={treePerms} />
      ) : (
        <NoCards text={t("common.noCards")} />
      )}
    </>
  );
}

import { headers } from "next/headers";
import { HeaderTools } from "@/components/header-tools";
import { NoCards, PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can, hasCards } from "@/lib/rbac";
import { appBase, gbpRedirectUri, getIntegrations, isChatWebhook, oauthPossible } from "@/server/integrations";
import { activeBranches, locationViews } from "@/server/review-sync";
import { requirePermission } from "@/server/session";
import { IntegrationsClient, type IntegView } from "./integrations-client";

/** Master data › Google integrations: paste credentials, test the connection, connect. */
export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePermission("integ");
  const perms = user.role.permissions;
  const show = { chat: can(perms, "integChat", "V"), places: can(perms, "integPlaces", "V"), gbp: can(perms, "integGbp", "V") };
  const { t } = await getI18n();
  const sp = await searchParams;
  const s = await getIntegrations();
  const base = appBase(await headers());
  const [locations, branches] = show.gbp && s.gbp?.refreshToken ? await Promise.all([locationViews(), activeBranches()]) : [[], []];
  // Only what the page needs to show: never a secret, only its last four characters.
  const view: IntegView = {
    show,
    places: show.places && s.places ? { hint: s.places.hint, test: s.places.test ?? null } : null,
    gbp: show.gbp && s.gbp
      ? {
          clientId: s.gbp.clientId,
          secretHint: s.gbp.secretHint,
          connected: Boolean(s.gbp.refreshToken),
          email: s.gbp.email ?? null,
          connectedAt: s.gbp.connectedAt ?? null,
          test: s.gbp.test ?? null,
        }
      : null,
    locations,
    branches: branches.map((b) => ({ id: b.id, name: b.name })),
    chat: show.chat && s.chat ? { hint: s.chat.hint, test: s.chat.test ?? null } : null,
    chatFromEnv: show.chat && !s.chat && isChatWebhook(process.env.GOOGLE_CHAT_WEBHOOK_URL ?? ""),
    redirectUri: gbpRedirectUri(base),
    oauthPossible: oauthPossible(base),
    notice: ["connected", "failed", "denied", "state", "noclient", "nohttps"].includes(sp.gbp ?? "") ? (sp.gbp as IntegView["notice"]) : null,
  };
  return (
    <>
      <PageHeader title={t("integ.title")} sub={t("integ.sub")} tools={<HeaderTools />} />
      {hasCards(perms, "integ") ? <IntegrationsClient view={view} /> : <NoCards text={t("common.noCards")} />}
    </>
  );
}

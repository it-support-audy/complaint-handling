import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { HeaderTools } from "@/components/header-tools";
import { PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can } from "@/lib/rbac";
import { appBase, gbpRedirectUri, getIntegrations, isChatWebhook, oauthPossible } from "@/server/integrations";
import { requireUser } from "@/server/session";
import { IntegrationsClient, type IntegView } from "./integrations-client";

/** Master data › Google integrations: paste credentials, test the connection, connect. */
export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!can(user.role.permissions, "roles", "E")) redirect("/");
  const { t } = await getI18n();
  const sp = await searchParams;
  const s = await getIntegrations();
  const base = appBase(await headers());
  // Only what the page needs to show: never a secret, only its last four characters.
  const view: IntegView = {
    places: s.places ? { hint: s.places.hint, test: s.places.test ?? null } : null,
    gbp: s.gbp
      ? {
          clientId: s.gbp.clientId,
          secretHint: s.gbp.secretHint,
          connected: Boolean(s.gbp.refreshToken),
          email: s.gbp.email ?? null,
          connectedAt: s.gbp.connectedAt ?? null,
          test: s.gbp.test ?? null,
        }
      : null,
    chat: s.chat ? { hint: s.chat.hint, test: s.chat.test ?? null } : null,
    chatFromEnv: !s.chat && isChatWebhook(process.env.GOOGLE_CHAT_WEBHOOK_URL ?? ""),
    redirectUri: gbpRedirectUri(base),
    oauthPossible: oauthPossible(base),
    notice: ["connected", "failed", "denied", "state", "noclient", "nohttps"].includes(sp.gbp ?? "") ? (sp.gbp as IntegView["notice"]) : null,
  };
  return (
    <>
      <PageHeader title={t("integ.title")} sub={t("integ.sub")}>
        <HeaderTools />
      </PageHeader>
      <IntegrationsClient view={view} />
    </>
  );
}

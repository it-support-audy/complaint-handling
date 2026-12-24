import { headers } from "next/headers";
import { HeaderTools } from "@/components/header-tools";
import { NoCards, PageHeader } from "@/components/ui";
import { getI18n } from "@/i18n/server";
import { can, hasCards } from "@/lib/rbac";
import { driveFiles } from "@/server/drive";
import { appBase, gbpRedirectUri, getIntegrations, isChatWebhook, oauthPossible } from "@/server/integrations";
import { activeBranches, locationViews } from "@/server/review-sync";
import { requirePermission } from "@/server/session";
import { IntegrationsClient, type IntegView } from "./integrations-client";

/** Moving files to Google Drive (a server action of this page) works for up to 25 seconds at a time. */
export const maxDuration = 60;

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
  const files = show.gbp ? await driveFiles() : null;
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
    drive: files
      ? { connected: Boolean(s.drive?.refreshToken), email: s.drive?.email ?? null, connectedAt: s.drive?.connectedAt ?? null, test: s.drive?.test ?? null, attempt: s.drive?.attempt ?? null, folder: s.drive?.folderId ? { id: s.drive.folderId, name: s.drive.folderName ?? null, shared: Boolean(s.drive.sharedDriveId) } : null, old: Boolean(s.drive?.old?.length), files }
      : null,
    canBook: can(perms, "surveySheet", "C"),
    sheets: show.gbp ? { connected: Boolean(s.sheets?.refreshToken), email: s.sheets?.email ?? null, connectedAt: s.sheets?.connectedAt ?? null, test: s.sheets?.test ?? null } : null,
    locations,
    branches: branches.map((b) => ({ id: b.id, name: b.name })),
    chat: show.chat && s.chat ? { hint: s.chat.hint, test: s.chat.test ?? null } : null,
    chatFromEnv: show.chat && !s.chat && isChatWebhook(process.env.GOOGLE_CHAT_WEBHOOK_URL ?? ""),
    redirectUri: gbpRedirectUri(base),
    oauthPossible: oauthPossible(base),
    notice: ["connected", "failed", "denied", "state", "noclient", "nohttps"].includes(sp.gbp ?? "") ? (sp.gbp as IntegView["notice"]) : null,
    driveNotice: ["connected", "failed", "denied", "state", "noclient", "nohttps", "account", "shared"].includes(sp.drive ?? "") ? (sp.drive as IntegView["driveNotice"]) : null,
    sheetsNotice: ["connected", "failed", "denied", "state", "noclient", "nohttps"].includes(sp.sheets ?? "") ? (sp.sheets as IntegView["sheetsNotice"]) : null,
  };
  return (
    <>
      <PageHeader title={t("integ.title")} sub={t("integ.sub")} tools={<HeaderTools />} />
      {hasCards(perms, "integ") ? <IntegrationsClient view={view} /> : <NoCards text={t("common.noCards")} />}
    </>
  );
}

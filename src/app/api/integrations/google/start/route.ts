import { randomBytes } from "node:crypto";
import { can } from "@/lib/rbac";
import { DRIVE_SCOPE } from "@/server/drive";
import { GBP_SCOPE, appBase, gbpRedirectUri, getIntegrations, oauthPossible } from "@/server/integrations";
import { getCurrentUser } from "@/server/session";
import { SHEETS_SCOPE } from "@/server/survey-workbook";

const STATE_COOKIE = "gbp_oauth_state";
const SCOPES = { gbp: GBP_SCOPE, drive: DRIVE_SCOPE, sheets: SHEETS_SCOPE };

/** Sends an IT admin to Google's consent screen to connect the Business Profile account, the one that stores the files (?for=drive, or ?for=shared to also pick a folder in a shared drive) or the one that reads the survey sheets (?for=sheets). */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "integGbp", "V")) return new Response("Forbidden", { status: 403 });
  const base = appBase();
  const asked = new URL(request.url).searchParams.get("for");
  const shared = asked === "shared";
  const what = shared ? "drive" : asked === "drive" || asked === "sheets" ? asked : "gbp";
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `/master/integrations?${what}=${q}` } });
  if (!base) return back("noappurl");
  const s = await getIntegrations();
  if (!s.gbp?.clientId) return back("noclient");
  if (!oauthPossible(base)) return back("nohttps");
  // The callback address is the same for all; the state tells it which account is coming back.
  const state = (shared ? "shared." : what === "gbp" ? "" : `${what}.`) + randomBytes(24).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: s.gbp.clientId,
    redirect_uri: gbpRedirectUri(base),
    response_type: "code",
    scope: `${SCOPES[what]} openid email`,
    access_type: "offline",
    // Often another account than the one for reviews, so Google has to ask which.
    prompt: what === "gbp" ? "consent" : "select_account consent",
    ...(what === "gbp" ? { include_granted_scopes: "true" } : {}),
    // Google's folder chooser as part of the consent screen. It works with this one scope only, and gives the app the picked folder and nothing else.
    ...(shared
      ? {
          scope: DRIVE_SCOPE,
          prompt: "consent",
          trigger_onepick: "true",
          allow_folder_selection: "true",
          mimetypes: "application/vnd.google-apps.folder",
          // The files so far belong to this account, so only it can bring them along.
          ...(s.drive?.refreshToken && s.drive.email ? { login_hint: s.drive.email } : {}),
        }
      : {}),
    state,
  }).toString();
  const secure = base.startsWith("https://") ? "; Secure" : "";
  return new Response(null, {
    status: 303,
    headers: {
      Location: url.toString(),
      "Set-Cookie": `${STATE_COOKIE}=${state}; Path=/api/integrations/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
    },
  });
}

import { randomBytes } from "node:crypto";
import { can } from "@/lib/rbac";
import { DRIVE_SCOPE } from "@/server/drive";
import { GBP_SCOPE, appBase, gbpRedirectUri, getIntegrations, oauthPossible } from "@/server/integrations";
import { getCurrentUser } from "@/server/session";
import { SHEETS_SCOPE } from "@/server/survey-workbook";

const STATE_COOKIE = "gbp_oauth_state";
const SCOPES = { gbp: GBP_SCOPE, drive: DRIVE_SCOPE, sheets: SHEETS_SCOPE };

/** Sends an IT admin to Google's consent screen to connect the Business Profile account, or with ?for=drive / ?for=sheets the one that stores the files / reads the survey sheets. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "integGbp", "V")) return new Response("Forbidden", { status: 403 });
  const base = appBase(request.headers);
  const asked = new URL(request.url).searchParams.get("for");
  const what = asked === "drive" || asked === "sheets" ? asked : "gbp";
  const back = (q: string) => Response.redirect(`${base}/master/integrations?${what}=${q}`, 303);
  const s = await getIntegrations();
  if (!s.gbp?.clientId) return back("noclient");
  if (!oauthPossible(base)) return back("nohttps");
  // The callback address is the same for all; the state tells it which account is coming back.
  const state = (what === "gbp" ? "" : `${what}.`) + randomBytes(24).toString("base64url");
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

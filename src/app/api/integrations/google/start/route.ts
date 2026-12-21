import { randomBytes } from "node:crypto";
import { can } from "@/lib/rbac";
import { GBP_SCOPE, appBase, gbpRedirectUri, getIntegrations, oauthPossible } from "@/server/integrations";
import { getCurrentUser } from "@/server/session";

const STATE_COOKIE = "gbp_oauth_state";

/** Sends an IT admin to Google's consent screen to connect the Business Profile account. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "integGbp", "V")) return new Response("Forbidden", { status: 403 });
  const base = appBase(request.headers);
  const back = (q: string) => Response.redirect(`${base}/master/integrations?gbp=${q}`, 303);
  const s = await getIntegrations();
  if (!s.gbp?.clientId) return back("noclient");
  if (!oauthPossible(base)) return back("nohttps");
  const state = randomBytes(24).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: s.gbp.clientId,
    redirect_uri: gbpRedirectUri(base),
    response_type: "code",
    scope: `${GBP_SCOPE} openid email`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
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

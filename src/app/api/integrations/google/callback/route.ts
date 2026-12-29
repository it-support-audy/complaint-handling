import { timingSafeEqual } from "node:crypto";
import { can } from "@/lib/rbac";
import { connectDrive, connectFailed, connectSharedDrive } from "@/server/drive";
import { audit } from "@/server/guard";
import { appBase, gbpExchangeCode, gbpRedirectUri, getIntegrations, saveIntegrations, testGbp } from "@/server/integrations";
import { open, seal } from "@/server/secret-box";
import { getCurrentUser } from "@/server/session";
import { connectSheets } from "@/server/survey-workbook";

const STATE_COOKIE = "gbp_oauth_state";

function cookie(request: Request, name: string) {
  const m = (request.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m?.[1] ?? "";
}
const same = (a: string, b: string) => a.length > 0 && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Google sends the admin back here with a code, which becomes the stored refresh token. */
export async function GET(request: Request) {
  const base = appBase();
  const clear = `${STATE_COOKIE}=; Path=/api/integrations/google; HttpOnly; SameSite=Lax; Max-Age=0`;
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const shared = state.startsWith("shared.");
  const drive = shared || state.startsWith("drive.");
  const sheets = state.startsWith("sheets.");
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `/master/integrations?${drive ? "drive" : sheets ? "sheets" : "gbp"}=${q}`, "Set-Cookie": clear } });

  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "integGbp", "V")) return new Response("Forbidden", { status: 403 });
  if (!base) return back("noappurl");
  if (!same(params.get("state") ?? "", cookie(request, STATE_COOKIE))) return back("state");
  if (params.get("error")) return back("denied");
  const code = params.get("code");
  const s = await getIntegrations();
  const secret = open(s.gbp?.clientSecret);
  if (!code || !s.gbp?.clientId || !secret) return back("noclient");

  const r = await gbpExchangeCode(s.gbp.clientId, secret, code, gbpRedirectUri(base));
  if (drive) {
    const picked = (params.get("picked_file_ids") ?? "").split(",")[0].trim();
    const test = "code" in r ? await connectFailed(r) : shared ? await connectSharedDrive(r.refreshToken, /^[\w-]+$/.test(picked) ? picked : null) : await connectDrive(r.refreshToken, r.email);
    await audit(user, "integration.connect", "drive", null, { email: "code" in r ? null : (r.email ?? (test.ok ? (await getIntegrations()).drive?.email : null) ?? null), shared, ok: test.ok, code: test.code });
    return back(test.ok ? (shared ? "shared" : "connected") : test.code === "driveAccount" ? "account" : "failed");
  }
  if (sheets) {
    const test = "code" in r ? r : await connectSheets(r.refreshToken, r.email);
    if ("code" in r && !s.sheets?.refreshToken) await saveIntegrations({ ...s, sheets: { ...s.sheets, test: r } });
    await audit(user, "integration.connect", "sheets", null, { email: "code" in r ? null : (r.email ?? null), ok: test.ok, code: test.code });
    return back(test.ok ? "connected" : "failed");
  }
  if ("code" in r) {
    await saveIntegrations({ ...s, gbp: { ...s.gbp, test: r } });
    return back("failed");
  }
  const { summary, ...test } = await testGbp(s.gbp.clientId, secret, r.refreshToken);
  void summary;
  await saveIntegrations({
    ...s,
    gbp: { ...s.gbp, refreshToken: seal(r.refreshToken), email: r.email, connectedAt: new Date().toISOString(), test },
  });
  await audit(user, "integration.connect", "gbp", null, { email: r.email ?? null, ok: test.ok });
  return back(test.ok ? "connected" : "failed");
}

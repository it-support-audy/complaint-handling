import { call, gbpAccessToken, getIntegrations, isState, type TestState } from "./integrations";
import { open } from "./secret-box";

/** Access tokens live an hour. */
const TOKEN_MS = 45 * 60_000;
const cached = new Map<string, { token: string; until: number }>();

/** An access token for a refresh token that was issued to the OAuth client saved in Integrations. */
export async function googleToken(refresh: string, fresh = false): Promise<{ token: string } | TestState> {
  const hit = cached.get(refresh);
  if (!fresh && hit && hit.until > Date.now()) return { token: hit.token };
  const { gbp } = await getIntegrations();
  const secret = open(gbp?.clientSecret);
  if (!gbp?.clientId || !secret) return { ok: false, code: "invalidClient", detail: "", at: new Date().toISOString() };
  const t = await gbpAccessToken(gbp.clientId, secret, refresh);
  if ("token" in t) {
    if (cached.size > 10) cached.clear();
    cached.set(refresh, { token: t.token, until: Date.now() + TOKEN_MS });
  }
  return t;
}

/** One JSON request to Google. `missing`: the file does not exist, or not for this account. */
export async function askGoogle<T>(refresh: string, url: string, init: RequestInit, explain: (status: number, body: unknown) => TestState): Promise<{ body: T } | { missing: true } | TestState> {
  for (let retry = false; ; retry = true) {
    const t = await googleToken(refresh, retry);
    if (!("token" in t)) return t;
    const r = await call(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${t.token}` } });
    if (isState(r)) return r;
    if (r.res.ok) return { body: r.body as T };
    if (r.res.status === 401 && !retry) continue; // the cached token was withdrawn
    if (r.res.status === 404) return { missing: true };
    return explain(r.res.status, r.body);
  }
}

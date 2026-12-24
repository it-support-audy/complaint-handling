import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { open } from "./secret-box";

const { appSettings } = schema;

export const INTEG_KEY = "googleIntegrations";
export const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";

export type TestCode =
  | "ok"
  | "invalidKey"
  | "apiDisabled"
  | "quotaZero"
  | "invalidClient"
  | "invalidGrant"
  | "denied"
  | "badWebhook"
  | "driveFull"
  | "driveScope"
  | "driveAccount"
  | "driveNoFolder"
  | "driveNotShared"
  | "driveReadOnly"
  | "driveGone"
  | "sheetsScope"
  | "sheetsExcel"
  | "network"
  | "http";
export type TestState = { ok: boolean; code: TestCode; detail: string; at: string };

/** Stored settings; every secret is sealed (see secret-box). */
export type Integrations = {
  places?: { key: string; hint: string; test?: TestState };
  gbp?: { clientId: string; clientSecret: string; secretHint: string; refreshToken?: string; email?: string; connectedAt?: string; test?: TestState };
  chat?: { webhook: string; hint: string; test?: TestState };
  /** Uses the OAuth client of `gbp`. E-mail and folder are kept after disconnecting: the files are still there. */
  drive?: {
    refreshToken?: string;
    email?: string;
    folderId?: string;
    folderName?: string;
    /** Set when the folder is in a shared drive. */
    sharedDriveId?: string;
    /** Earlier folders that still hold files. */
    old?: { folderId: string; sharedDriveId?: string }[];
    connectedAt?: string;
    test?: TestState;
    /** Why the last try to connect something else failed; the connection above still works. */
    attempt?: TestState;
  };
  /** Reads the survey spreadsheets, also with the OAuth client of `gbp`. */
  sheets?: { refreshToken?: string; email?: string; connectedAt?: string; test?: TestState };
};

export async function getIntegrations(): Promise<Integrations> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, INTEG_KEY));
  return (row?.value as Integrations | undefined) ?? {};
}

export async function saveIntegrations(v: Integrations) {
  await db.insert(appSettings).values({ key: INTEG_KEY, value: v }).onConflictDoUpdate({ target: appSettings.key, set: { value: v } });
}

/** Google Chat webhook: the one saved in Integrations, else GOOGLE_CHAT_WEBHOOK_URL. */
export async function chatWebhook(): Promise<string | null> {
  const saved = open((await getIntegrations()).chat?.webhook);
  const url = saved ?? process.env.GOOGLE_CHAT_WEBHOOK_URL ?? "";
  return isChatWebhook(url) ? url : null;
}

export const isChatWebhook = (url: string) => /^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^/?#]+\/messages\?/.test(url);

const now = () => new Date().toISOString();
const result = (ok: boolean, code: TestCode, detail = ""): TestState => ({ ok, code, detail: detail.slice(0, 400), at: now() });

export type GoogleError = { error?: { message?: string; status?: string; details?: { reason?: string }[] } | string; error_description?: string };

/** Maps a Google error response to a short code the page explains in the user's language. */
export function classify(status: number, body: GoogleError): TestState {
  const e = typeof body.error === "object" ? body.error : undefined;
  const msg = e?.message ?? body.error_description ?? (typeof body.error === "string" ? body.error : "") ?? "";
  const reasons = (e?.details ?? []).map((d) => d.reason ?? "");
  if (typeof body.error === "string") {
    if (body.error === "invalid_client" || body.error === "unauthorized_client") return result(false, "invalidClient", msg);
    if (body.error === "invalid_grant") return result(false, "invalidGrant", msg);
  }
  if (reasons.includes("API_KEY_INVALID") || /API key not valid/i.test(msg)) return result(false, "invalidKey", msg);
  if (reasons.includes("SERVICE_DISABLED") || /has not been used|is disabled/i.test(msg)) return result(false, "apiDisabled", msg);
  if (status === 429 || e?.status === "RESOURCE_EXHAUSTED") return result(false, "quotaZero", msg);
  if (status === 403 || status === 401) return result(false, "denied", msg);
  return result(false, "http", `HTTP ${status}${msg ? ` · ${msg}` : ""}`);
}

export async function call(url: string | URL, init: RequestInit): Promise<{ res: Response; body: unknown } | TestState> {
  try {
    const res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(15_000), cache: "no-store" });
    const text = await res.text();
    let body: unknown = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { error: { message: text.slice(0, 200) } };
    }
    return { res, body };
  } catch (err) {
    return result(false, "network", err instanceof Error ? err.message : String(err));
  }
}
export const isState = (x: unknown): x is TestState => typeof x === "object" && x !== null && "code" in x && "at" in x;

/* ---------------- Places API (New) ---------------- */

export type PlaceHit = { id: string; name: string; address: string };

/** Text Search with IDs, names and addresses only: proves the key works and finds Place IDs. */
export async function testPlaces(apiKey: string, query: string): Promise<TestState & { places?: PlaceHit[] }> {
  const r = await call("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress",
    },
    body: JSON.stringify({ textQuery: query, languageCode: "id", regionCode: "ID", pageSize: 5 }),
  });
  if (isState(r)) return r;
  if (!r.res.ok) return classify(r.res.status, r.body as GoogleError);
  const places = ((r.body as { places?: { id: string; displayName?: { text?: string }; formattedAddress?: string }[] }).places ?? []).map((p) => ({
    id: p.id,
    name: p.displayName?.text ?? "",
    address: p.formattedAddress ?? "",
  }));
  return { ...result(true, "ok", String(places.length)), places };
}

/* ---------------- Business Profile API ---------------- */

/** A fresh access token from the stored refresh token. */
export async function gbpAccessToken(clientId: string, clientSecret: string, refreshToken: string): Promise<{ token: string } | TestState> {
  const r = await call("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  if (isState(r)) return r;
  const b = r.body as { access_token?: string } & GoogleError;
  if (!r.res.ok || !b.access_token) return classify(r.res.status, b);
  return { token: b.access_token };
}

export type GbpSummary = { accounts: number; locations: number; sample: string[] };

/** Lists the accounts the connected Google account can manage and counts their locations. */
export async function testGbp(clientId: string, clientSecret: string, refreshToken: string): Promise<TestState & { summary?: GbpSummary }> {
  const t = await gbpAccessToken(clientId, clientSecret, refreshToken);
  if ("code" in t) return t;
  const auth = { Authorization: `Bearer ${t.token}` };
  const acc = await call("https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20", { headers: auth });
  if (isState(acc)) return acc;
  if (!acc.res.ok) return classify(acc.res.status, acc.body as GoogleError);
  const accounts = (acc.body as { accounts?: { name: string }[] }).accounts ?? [];
  let locations = 0;
  const sample: string[] = [];
  for (const a of accounts) {
    let pageToken = "";
    for (let page = 0; page < 10; page++) {
      const url = new URL(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations`);
      url.searchParams.set("readMask", "name,title");
      url.searchParams.set("pageSize", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const loc = await call(url, { headers: auth });
      if (isState(loc)) return loc;
      if (!loc.res.ok) return classify(loc.res.status, loc.body as GoogleError);
      const b = loc.body as { locations?: { title?: string }[]; nextPageToken?: string };
      locations += b.locations?.length ?? 0;
      for (const l of b.locations ?? []) if (sample.length < 5 && l.title) sample.push(l.title);
      if (!b.nextPageToken) break;
      pageToken = b.nextPageToken;
    }
  }
  return { ...result(true, "ok"), summary: { accounts: accounts.length, locations, sample } };
}

/** Exchanges the code from Google's consent screen for a refresh token and the account's e-mail. */
export async function gbpExchangeCode(clientId: string, clientSecret: string, code: string, redirectUri: string) {
  const r = await call("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  if (isState(r)) return r;
  const b = r.body as { refresh_token?: string; id_token?: string } & GoogleError;
  if (!r.res.ok) return classify(r.res.status, b);
  if (!b.refresh_token) return result(false, "invalidGrant", "Google did not return a refresh token");
  let email: string | undefined;
  try {
    // Straight from Google's token endpoint over TLS, so the payload is read without verifying it.
    const payload = JSON.parse(Buffer.from((b.id_token ?? "").split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string };
    email = payload.email;
  } catch {
    email = undefined;
  }
  return { refreshToken: b.refresh_token, email };
}

/* ---------------- Google Chat ---------------- */

export async function testChat(webhook: string): Promise<TestState> {
  if (!isChatWebhook(webhook)) return result(false, "badWebhook");
  const r = await call(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ text: "✅ Tes koneksi dari PEQM-Portal berhasil. Ping akan masuk ke space ini." }),
  });
  if (isState(r)) return r;
  if (!r.res.ok) {
    // A webhook carries its own key and token: any of those errors means the webhook is wrong or was deleted.
    const c = classify(r.res.status, r.body as GoogleError);
    return ["invalidKey", "denied", "http"].includes(c.code) ? { ...c, code: "badWebhook" } : c;
  }
  return result(true, "ok");
}

/* ---------------- OAuth redirect ---------------- */

/** Public base address of the app: APP_URL, else the address the request came in on. */
export function appBase(headers: Headers): string {
  const env = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (env) return env;
  const proto = (headers.get("x-forwarded-proto") ?? "http").split(",")[0].trim();
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost").split(",")[0].trim();
  return `${proto}://${host}`;
}

export const gbpRedirectUri = (base: string) => `${base}/api/integrations/google/callback`;

/**
 * Google only accepts OAuth redirects to https addresses on a real domain (or localhost), so the
 * "Connect with Google" button works on a domain with HTTPS; on a bare IP the token is pasted.
 */
export function oauthPossible(base: string) {
  try {
    const u = new URL(base);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return true;
    return u.protocol === "https:" && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname);
  } catch {
    return false;
  }
}

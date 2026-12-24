"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { can } from "@/lib/rbac";
import { audit, guarded } from "@/server/guard";
import {
  getIntegrations,
  isChatWebhook,
  saveIntegrations,
  testChat,
  testGbp,
  testPlaces,
  type GbpSummary,
  type PlaceHit,
  type TestState,
} from "@/server/integrations";
import { checkDrive, driveFiles, moveFiles, relocateFiles } from "@/server/drive";
import { refreshLocations, saveLocationBranches, type SyncCode } from "@/server/review-sync";
import { hint, open, seal } from "@/server/secret-box";
import { getCurrentUser, type CurrentUser } from "@/server/session";
import { checkSheets } from "@/server/survey-workbook";

/** Integrations hold company-wide credentials: each one is managed only by roles that were given its card. */
const CARD = { chat: "integChat", places: "integPlaces", gbp: "integGbp", drive: "integGbp", sheets: "integGbp" } as const;
async function admin(which: keyof typeof CARD): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  return user && can(user.role.permissions, CARD[which], "V") ? user : null;
}

type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const forbidden = { ok: false as const, error: "common.forbidden" };
const done = () => revalidatePath("/master/integrations");

const secretStr = (max: number) => z.string().trim().max(max);

/* ---------------- Places API ---------------- */

/** Tests the pasted key (or the saved one when the field is empty) with a text search. */
export async function testPlacesAction(key: string, query: string): Promise<Res<{ test: TestState; places: PlaceHit[] }>> {
  return guarded(() => doTestPlaces(key, query));
}

async function doTestPlaces(key: string, query: string): Promise<Res<{ test: TestState; places: PlaceHit[] }>> {
  const user = await admin("places");
  if (!user) return forbidden;
  const v = z.object({ key: secretStr(200), query: z.string().trim().min(2).max(120) }).safeParse({ key, query });
  if (!v.success) return { ok: false, error: "integ.errQuery" };
  const s = await getIntegrations();
  const apiKey = v.data.key || open(s.places?.key);
  if (!apiKey) return { ok: false, error: "integ.errEmpty" };
  const r = await testPlaces(apiKey, v.data.query);
  const { places = [], ...test } = r;
  if (!v.data.key && s.places) {
    await saveIntegrations({ ...s, places: { ...s.places, test } });
    done();
  }
  return { ok: true, test, places };
}

export async function savePlacesAction(key: string): Promise<Res<{ test: TestState }>> {
  return guarded(() => doSavePlaces(key));
}

async function doSavePlaces(key: string): Promise<Res<{ test: TestState }>> {
  const user = await admin("places");
  if (!user) return forbidden;
  const v = secretStr(200).min(20).safeParse(key);
  if (!v.success) return { ok: false, error: "integ.errEmpty" };
  const { places: _hits, ...test } = await testPlaces(v.data, "Audy Dental");
  void _hits;
  const s = await getIntegrations();
  await saveIntegrations({ ...s, places: { key: seal(v.data), hint: hint(v.data), test } });
  await audit(user, "integration.save", "places", null, { ok: test.ok });
  done();
  return { ok: true, test };
}

/* ---------------- Business Profile API ---------------- */

const gbpSchema = z.object({
  clientId: z.string().trim().max(200).regex(/^$|\.apps\.googleusercontent\.com$/),
  clientSecret: secretStr(200),
  refreshToken: secretStr(512),
});

/**
 * Saves the OAuth client and, when pasted, a refresh token (e.g. from the OAuth Playground).
 * Empty secret fields keep what is stored. With a token the connection is tested at once.
 */
export async function saveGbpAction(input: z.input<typeof gbpSchema>): Promise<Res<{ test?: TestState; summary?: GbpSummary }>> {
  return guarded(() => doSaveGbp(input));
}

async function doSaveGbp(input: z.input<typeof gbpSchema>): Promise<Res<{ test?: TestState; summary?: GbpSummary }>> {
  const user = await admin("gbp");
  if (!user) return forbidden;
  const v = gbpSchema.safeParse(input);
  if (!v.success) return { ok: false, error: "integ.errClientId" };
  const s = await getIntegrations();
  const clientId = v.data.clientId || s.gbp?.clientId || "";
  const secret = v.data.clientSecret || open(s.gbp?.clientSecret) || "";
  if (!clientId || !secret) return { ok: false, error: "integ.errEmpty" };
  // A different OAuth client invalidates the old token: it was issued to the old client.
  const sameClient = s.gbp?.clientId === clientId;
  if (!sameClient && (s.drive?.refreshToken || s.sheets?.refreshToken)) return { ok: false, error: "integ.errClientUsed" };
  const token = v.data.refreshToken || (sameClient ? open(s.gbp?.refreshToken) : null) || "";
  let test: TestState | undefined;
  let summary: GbpSummary | undefined;
  if (token) ({ summary, ...test } = await testGbp(clientId, secret, token));
  await saveIntegrations({
    ...s,
    gbp: {
      clientId,
      clientSecret: seal(secret),
      secretHint: hint(secret),
      ...(token ? { refreshToken: seal(token) } : {}),
      ...(v.data.refreshToken ? { connectedAt: new Date().toISOString() } : sameClient && s.gbp?.connectedAt ? { connectedAt: s.gbp.connectedAt, email: s.gbp.email } : {}),
      ...(test ? { test } : {}),
    },
  });
  await audit(user, "integration.save", "gbp", null, { ok: test?.ok ?? null, token: Boolean(v.data.refreshToken) });
  done();
  return { ok: true, test, summary };
}

export async function testGbpAction(): Promise<Res<{ test: TestState; summary?: GbpSummary }>> {
  return guarded(() => doTestGbp());
}

async function doTestGbp(): Promise<Res<{ test: TestState; summary?: GbpSummary }>> {
  const user = await admin("gbp");
  if (!user) return forbidden;
  const s = await getIntegrations();
  const secret = open(s.gbp?.clientSecret);
  const token = open(s.gbp?.refreshToken);
  if (!s.gbp?.clientId || !secret || !token) return { ok: false, error: "integ.errNotConnected" };
  const { summary, ...test } = await testGbp(s.gbp.clientId, secret, token);
  await saveIntegrations({ ...s, gbp: { ...s.gbp, test } });
  done();
  return { ok: true, test, summary };
}

/** Forgets the Google account (keeps the OAuth client so it can be connected again). */
export async function disconnectGbpAction(): Promise<Res> {
  return guarded(() => doDisconnectGbp());
}

async function doDisconnectGbp(): Promise<Res> {
  const user = await admin("gbp");
  if (!user) return forbidden;
  const s = await getIntegrations();
  if (s.gbp) {
    const { clientId, clientSecret, secretHint } = s.gbp;
    await saveIntegrations({ ...s, gbp: { clientId, clientSecret, secretHint } });
    await audit(user, "integration.disconnect", "gbp", null);
  }
  done();
  return { ok: true };
}

/** Reads the clinic locations again from Google; new ones are matched to their branch by name. */
export async function loadLocationsAction(): Promise<Res<{ total: number }> | { ok: false; error: string; code: SyncCode; detail: string }> {
  const user = await admin("gbp");
  if (!user) return forbidden;
  const r = await refreshLocations();
  if (!r.ok) return { ok: false, error: r.code === "notConnected" ? "integ.errNotConnected" : `integ.code.${r.code}`, code: r.code, detail: r.detail };
  done();
  return { ok: true, total: r.total };
}

const pairsSchema = z.array(z.object({ name: z.string().regex(/^locations\/[\w-]{1,60}$/), branchId: z.uuid().nullable() })).max(500);

/** Which branch each Google location belongs to. */
export async function saveLocationsAction(input: z.input<typeof pairsSchema>): Promise<Res> {
  return guarded(() => doSaveLocations(input));
}

async function doSaveLocations(input: z.input<typeof pairsSchema>): Promise<Res> {
  const user = await admin("gbp");
  if (!user) return forbidden;
  const v = pairsSchema.safeParse(input);
  if (!v.success) return { ok: false, error: "common.failed" };
  if ((await saveLocationBranches(v.data)) === "taken") return { ok: false, error: "integ.locTaken" };
  await audit(user, "integration.locations", "gbp", null, { pairs: v.data });
  done();
  revalidatePath("/reviews");
  return { ok: true };
}

/* ---------------- Google Drive ---------------- */

export async function testDriveAction(): Promise<Res<{ test: TestState }>> {
  return guarded(async () => {
    if (!(await admin("drive"))) return forbidden;
    const test = await checkDrive();
    if (!test) return { ok: false as const, error: "integ.errNotConnected" };
    done();
    return { ok: true as const, test };
  });
}

/** Moves files uploaded before Drive was connected; the page calls again while some are `left`. */
export async function moveFilesAction(): Promise<Res<{ moved: number; left: number; test: TestState | null }>> {
  return guarded(async () => {
    const user = await admin("drive");
    if (!user) return forbidden;
    const r = await moveFiles({ all: true, budgetMs: 25_000 });
    if (!r) return { ok: false as const, error: "integ.errNotConnected" };
    if (r.moved) await audit(user, "integration.move_files", "drive", null, { moved: r.moved, left: r.left });
    done();
    return { ok: true as const, moved: r.moved, left: r.left, test: r.error };
  });
}

/** Brings files from the earlier folder to the one chosen later; the page calls again while some are `left`. */
export async function relocateFilesAction(): Promise<Res<{ moved: number; left: number; test: TestState | null }>> {
  return guarded(async () => {
    const user = await admin("drive");
    if (!user) return forbidden;
    const r = (await relocateFiles()) ?? { moved: 0, left: 0, error: null };
    if (r.moved) await audit(user, "integration.move_files", "drive", null, { moved: r.moved, left: r.left, relocated: true });
    done();
    return { ok: true as const, moved: r.moved, left: r.left, test: r.error };
  });
}

/** Forgets the Google account. The files stay in its Drive and open again once it is reconnected. */
export async function disconnectDriveAction(): Promise<Res> {
  return guarded(async () => {
    const user = await admin("drive");
    if (!user) return forbidden;
    const s = await getIntegrations();
    if (s.drive) {
      const { email, folderId, folderName, sharedDriveId, old } = s.drive;
      // An empty folder in a shared drive is forgotten too, so the next connection can choose again.
      const keep = !sharedDriveId || (await driveFiles()).moved > 0;
      await saveIntegrations({ ...s, drive: keep ? { email, folderId, folderName, sharedDriveId, old } : undefined });
      await audit(user, "integration.disconnect", "drive", null);
    }
    done();
    return { ok: true as const };
  });
}

/* ---------------- Google Sheets ---------------- */

export async function testSheetsAction(): Promise<Res<{ test: TestState }>> {
  return guarded(async () => {
    if (!(await admin("sheets"))) return forbidden;
    const test = await checkSheets();
    if (!test) return { ok: false as const, error: "integ.errNotConnected" };
    done();
    return { ok: true as const, test };
  });
}

/** Forgets the Google account. The spreadsheets stay listed and every answer that was read stays stored. */
export async function disconnectSheetsAction(): Promise<Res> {
  return guarded(async () => {
    const user = await admin("sheets");
    if (!user) return forbidden;
    const s = await getIntegrations();
    delete s.sheets;
    await saveIntegrations(s);
    await audit(user, "integration.disconnect", "sheets", null);
    done();
    return { ok: true as const };
  });
}

/* ---------------- Google Chat ---------------- */

/** Sends a test message to the pasted webhook (or the saved one) and saves it when it works. */
export async function saveChatAction(webhook: string): Promise<Res<{ test: TestState }>> {
  return guarded(() => doSaveChat(webhook));
}

async function doSaveChat(webhook: string): Promise<Res<{ test: TestState }>> {
  const user = await admin("chat");
  if (!user) return forbidden;
  const v = secretStr(1000).safeParse(webhook);
  if (!v.success) return { ok: false, error: "integ.errWebhook" };
  const s = await getIntegrations();
  const url = v.data || open(s.chat?.webhook) || "";
  if (!url) return { ok: false, error: "integ.errEmpty" };
  if (!isChatWebhook(url)) return { ok: false, error: "integ.errWebhook" };
  const test = await testChat(url);
  if (v.data && !test.ok) return { ok: true, test }; // a webhook that does not work is not saved
  await saveIntegrations({ ...s, chat: { webhook: seal(url), hint: hint(url), test } });
  if (v.data) await audit(user, "integration.save", "chat", null, { ok: test.ok });
  done();
  return { ok: true, test };
}

export async function removeIntegrationAction(which: "places" | "gbp" | "chat"): Promise<Res> {
  return guarded(() => doRemoveIntegration(which));
}

async function doRemoveIntegration(which: "places" | "gbp" | "chat"): Promise<Res> {
  if (!["places", "gbp", "chat"].includes(which)) return forbidden;
  const user = await admin(which);
  if (!user) return forbidden;
  const s = await getIntegrations();
  if (which === "gbp" && (s.drive?.refreshToken || s.sheets?.refreshToken)) return { ok: false, error: "integ.errClientUsed" };
  delete s[which];
  await saveIntegrations(s);
  await audit(user, "integration.remove", which, null);
  done();
  return { ok: true };
}

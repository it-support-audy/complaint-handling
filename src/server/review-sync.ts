import { and, asc, count, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { matchLocations, originalText, starNumber } from "@/lib/gbp";
import { dayStart, monthKey } from "@/lib/period";
import { sameText } from "@/lib/reviews";
import { call, classify, gbpAccessToken, getIntegrations, isState, type GoogleError, type TestCode } from "./integrations";
import { open } from "./secret-box";

/**
 * Pulls Google Business Profile reviews into google_reviews.
 *  - Only locations matched to a branch (gbp_locations) are read.
 *  - The first sync of a location reads back to 1 January of last year; after that only the last
 *    RECENT_DAYS are read again, which also picks up edited reviews and replies made in Google Maps.
 *  - A sync sends nothing to Google (see review-reply.ts for replies) and creates no complaint: both
 *    stay a person's decision.
 */

const { gbpLocations, googleReviews, branches, appSettings } = schema;

/** Opening Google Reviews starts a sync when a location was last read longer ago than this. */
export const REVIEWS_STALE_MS = 30 * 60_000;
const RECENT_DAYS = 60;
const DAY_MS = 86_400_000;
/** A claim older than this was left behind by a run that was cut off. */
const CLAIM_MS = 6 * 60_000;
/** Google's list can still miss a reply that was sent a moment ago. */
const REPLY_LAG_MS = 60 * 60_000;
const WORKERS = 5;
const PAGE_SIZE = 50;
const MAX_PAGES = 100;
/** Google allows 300 requests per minute per project; stay below it. */
const GAP_MS = 250;
const SYNC_KEY = "gbpReviewSync";

export type SyncCode = TestCode | "notConnected";
export type LastRun = { at: string; ok: boolean; code: SyncCode; detail: string; added: number; updated: number };
export type SyncResult = LastRun & { synced: number; failed: number; remaining: number };

export type GoogleReply = { comment?: string; updateTime?: string; reviewReplyState?: string };
export type GoogleReview = {
  reviewId?: string;
  reviewer?: { displayName?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: GoogleReply;
};
type ReviewPage = { reviews?: GoogleReview[]; averageRating?: number; totalReviewCount?: number; nextPageToken?: string };
type LocationRow = typeof gbpLocations.$inferSelect;

/** A problem that affects every location (token, quota, API switched off): the run stops. */
export class SyncStop extends Error {
  constructor(
    readonly code: SyncCode,
    readonly detail = "",
  ) {
    super(code);
  }
}
const STOPS: TestCode[] = ["apiDisabled", "quotaZero", "invalidClient", "invalidGrant", "network"];

/** Spaces requests out over all workers of this run. */
function pacer(gap: number) {
  let next = 0;
  return async () => {
    const at = Math.max(Date.now(), next);
    next = at + gap;
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
  };
}

export async function accessToken(): Promise<string> {
  const { gbp } = await getIntegrations();
  const secret = open(gbp?.clientSecret);
  const refresh = open(gbp?.refreshToken);
  if (!gbp?.clientId || !secret || !refresh) throw new SyncStop("notConnected");
  const t = await gbpAccessToken(gbp.clientId, secret, refresh);
  if ("code" in t) throw new SyncStop(t.code, t.detail);
  return t.token;
}

/** GET that throws SyncStop for problems of the whole connection and returns the code for the rest. */
async function get<T>(url: URL, token: string): Promise<T | { failed: TestCode; detail: string }> {
  const r = await call(url, { headers: { Authorization: `Bearer ${token}` } });
  const bad = isState(r) ? r : r.res.ok ? null : classify(r.res.status, r.body as GoogleError);
  if (!bad) return (r as { body: unknown }).body as T;
  if (STOPS.includes(bad.code)) throw new SyncStop(bad.code, bad.detail);
  return { failed: bad.code, detail: bad.detail };
}
const isFailed = (x: object): x is { failed: TestCode; detail: string } => "failed" in x;

/* ---------------- Locations ---------------- */

type GoogleLocation = {
  name: string;
  title?: string;
  storeCode?: string;
  storefrontAddress?: { addressLines?: string[]; locality?: string };
  metadata?: { mapsUri?: string };
};

/** Reads the list of locations from Google and matches the ones whose branch is certain. */
async function readLocations(token: string) {
  const found = new Map<string, GoogleLocation & { account: string }>();
  let accountToken = "";
  do {
    const url = new URL("https://mybusinessaccountmanagement.googleapis.com/v1/accounts");
    url.searchParams.set("pageSize", "20");
    if (accountToken) url.searchParams.set("pageToken", accountToken);
    const acc = await get<{ accounts?: { name: string }[]; nextPageToken?: string }>(url, token);
    if (isFailed(acc)) throw new SyncStop(acc.failed, acc.detail);
    for (const a of acc.accounts ?? []) {
      let pageToken = "";
      do {
        const u = new URL(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations`);
        u.searchParams.set("readMask", "name,title,storeCode,storefrontAddress,metadata");
        u.searchParams.set("pageSize", "100");
        if (pageToken) u.searchParams.set("pageToken", pageToken);
        const page = await get<{ locations?: GoogleLocation[]; nextPageToken?: string }>(u, token);
        if (isFailed(page)) throw new SyncStop(page.failed, page.detail);
        // The same location can be listed under several accounts; one of them is enough.
        for (const l of page.locations ?? []) if (!found.has(l.name)) found.set(l.name, { ...l, account: a.name });
        pageToken = page.nextPageToken ?? "";
      } while (pageToken);
    }
    accountToken = acc.nextPageToken ?? "";
  } while (accountToken);

  const list = [...found.values()];
  if (list.length) {
    await db
      .insert(gbpLocations)
      .values(
        list.map((l) => ({
          name: l.name,
          account: l.account,
          title: (l.title ?? l.name).slice(0, 200),
          address: [...(l.storefrontAddress?.addressLines ?? []), l.storefrontAddress?.locality].filter(Boolean).join(", ").slice(0, 300) || null,
          storeCode: l.storeCode?.slice(0, 80) || null,
          mapsUrl: l.metadata?.mapsUri?.slice(0, 500) || null,
        })),
      )
      .onConflictDoUpdate({
        target: gbpLocations.name,
        set: {
          account: sql`excluded.account`,
          title: sql`excluded.title`,
          address: sql`excluded.address`,
          storeCode: sql`excluded.store_code`,
          mapsUrl: sql`excluded.maps_url`,
        },
      });
    await autoMatch();
  }
  return list.length;
}

async function autoMatch() {
  const [locs, all] = await Promise.all([db.select().from(gbpLocations), activeBranches()]);
  const taken = new Set(locs.map((l) => l.branchId).filter(Boolean));
  const { exact } = matchLocations(locs, all);
  for (const l of locs) {
    const id = exact.get(l.name);
    if (!id || l.branchId || l.manual || taken.has(id)) continue;
    taken.add(id);
    try {
      await db.update(gbpLocations).set({ branchId: id }).where(eq(gbpLocations.name, l.name));
    } catch (e) {
      // Another sync that started at the same moment matched this branch first.
      if (((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) !== "23505") throw e;
    }
  }
}

export const activeBranches = () => db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches).where(eq(branches.active, true)).orderBy(asc(branches.name));

export async function refreshLocations(): Promise<{ ok: true; total: number } | { ok: false; code: SyncCode; detail: string }> {
  try {
    return { ok: true, total: await readLocations(await accessToken()) };
  } catch (e) {
    if (e instanceof SyncStop) return { ok: false, code: e.code, detail: e.detail };
    throw e;
  }
}

export type LocationView = { name: string; title: string; address: string; branchId: string | null; suggestedId: string | null; syncedAt: string | null; error: string | null };

/** Locations for the admin's matching table: the ones still without a branch first. */
export async function locationViews(): Promise<LocationView[]> {
  const [locs, all] = await Promise.all([db.select().from(gbpLocations).orderBy(asc(gbpLocations.title)), activeBranches()]);
  const { exact, suggested } = matchLocations(locs, all);
  const taken = new Set(locs.map((l) => l.branchId).filter(Boolean));
  return locs
    .map((l) => {
      const guess = l.branchId || l.manual ? undefined : (exact.get(l.name) ?? suggested.get(l.name));
      return {
        name: l.name,
        title: l.title,
        address: l.address ?? "",
        branchId: l.branchId,
        suggestedId: guess && !taken.has(guess) ? guess : null,
        syncedAt: l.syncedAt?.toISOString() ?? null,
        error: l.lastError,
      };
    })
    .sort((a, b) => Number(Boolean(a.branchId)) - Number(Boolean(b.branchId)));
}

/** Saves an admin's matching. Reviews already synced from a location move along to its new branch. */
export async function saveLocationBranches(pairs: { name: string; branchId: string | null }[]): Promise<"ok" | "taken"> {
  const names = pairs.map((p) => p.name);
  const wanted = pairs.map((p) => p.branchId).filter((x): x is string => Boolean(x));
  if (!names.length) return "ok";
  if (new Set(wanted).size !== wanted.length) return "taken";
  return db.transaction(async (tx) => {
    if (wanted.length) {
      const other = await tx.select({ name: gbpLocations.name, branchId: gbpLocations.branchId }).from(gbpLocations).where(inArray(gbpLocations.branchId, wanted));
      if (other.some((o) => !names.includes(o.name))) return "taken" as const;
    }
    // Cleared first, so two locations can swap branches.
    await tx.update(gbpLocations).set({ branchId: null, manual: true }).where(inArray(gbpLocations.name, names));
    for (const p of pairs) {
      if (!p.branchId) continue;
      await tx.update(gbpLocations).set({ branchId: p.branchId, lastError: null }).where(eq(gbpLocations.name, p.name));
      await tx
        .update(googleReviews)
        .set({ branchId: p.branchId })
        .where(and(eq(googleReviews.gbpLocation, p.name), ne(googleReviews.branchId, p.branchId)));
    }
    return "ok" as const;
  });
}

/* ---------------- Reviews ---------------- */

const jakartaDay = (d: Date) => Math.floor((d.getTime() + 7 * 3_600_000) / DAY_MS);
const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Same review typed in or imported from CSV earlier: same person, stars, start of text, day (± 1). */
function sameReview(a: { author: string; rating: number; text: string; reviewedAt: Date }, b: typeof a) {
  return a.rating === b.rating && fold(a.author) === fold(b.author) && fold(a.text).slice(0, 40) === fold(b.text).slice(0, 40) && Math.abs(jakartaDay(a.reviewedAt) - jakartaDay(b.reviewedAt)) <= 1;
}

/** Google's moderation result in our terms; null when there is nothing to tell. */
export const moderation = (r: GoogleReply | undefined) => (r?.reviewReplyState === "REJECTED" ? "rejected" : r?.reviewReplyState === "PENDING" ? "pending" : null);

/** What to change in a stored reply, given what Google shows now. */
function replyChange(row: typeof googleReviews.$inferSelect, g: { reply: string | null; repliedAt: Date | null; replyState: string | null }): Partial<typeof googleReviews.$inferInsert> {
  const newer = Boolean(row.repliedAt && (!g.repliedAt || row.repliedAt > g.repliedAt));
  const same = Boolean(row.reply && g.reply && sameText(row.reply, g.reply));
  if (row.repliedById && !same) {
    // Written in the app and not at Google yet: kept, someone still has to send it.
    if (!row.replyState && newer) return {};
    if (row.replyState && newer && Date.now() - row.repliedAt!.getTime() < REPLY_LAG_MS) return {};
  }
  const author = same ? row.repliedById : null;
  const state = g.replyState ?? (author ? "sent" : null);
  if ((same || row.reply === g.reply) && row.replyState === state && row.repliedById === author) return {};
  return { reply: g.reply, repliedAt: g.repliedAt, repliedById: author, replyState: state };
}

type Imported = { id: string; author: string; rating: number; text: string; reviewedAt: Date };

async function storePage(loc: LocationRow, branchId: string, reviews: GoogleReview[], imported: Imported[]) {
  const incoming = reviews.flatMap((r) => {
    const rating = starNumber(r.starRating);
    if (!r.reviewId || !rating || !r.createTime) return [];
    const reply = originalText(r.reviewReply?.comment).slice(0, 4000) || null;
    return [
      {
        externalId: r.reviewId.slice(0, 300),
        author: (r.reviewer?.displayName ?? "").trim().slice(0, 120) || "Google user",
        rating,
        text: originalText(r.comment).slice(0, 4000),
        reviewedAt: new Date(r.createTime),
        reply,
        repliedAt: reply ? new Date(r.reviewReply?.updateTime ?? r.createTime) : null,
        replyState: reply ? moderation(r.reviewReply) : null,
      },
    ];
  });
  if (!incoming.length) return { added: 0, updated: 0 };
  const known = new Map(
    (
      await db
        .select()
        .from(googleReviews)
        .where(inArray(googleReviews.externalId, incoming.map((r) => r.externalId)))
    ).map((r) => [r.externalId!, r]),
  );

  const fresh: (typeof googleReviews.$inferInsert)[] = [];
  let updated = 0;
  for (const r of incoming) {
    const row = known.get(r.externalId);
    if (!row) {
      const at = imported.findIndex((x) => sameReview(x, r));
      if (at < 0) {
        fresh.push({ ...r, branchId, gbpLocation: loc.name, appreciation: r.rating === 5 && r.text.length > 0 });
        continue;
      }
      // Taken over instead of added twice; its complaint, acknowledgement and reply stay.
      const [twin] = imported.splice(at, 1);
      await db
        .update(googleReviews)
        .set({ externalId: r.externalId, gbpLocation: loc.name, text: r.text, reviewedAt: r.reviewedAt, ...(r.reply ? { reply: r.reply, repliedAt: r.repliedAt, repliedById: null, replyState: r.replyState } : {}) })
        .where(eq(googleReviews.id, twin.id));
      updated++;
      continue;
    }
    const change: Partial<typeof googleReviews.$inferInsert> = {};
    if (row.gbpLocation !== loc.name) Object.assign(change, { gbpLocation: loc.name, branchId });
    if (row.rating !== r.rating) change.rating = r.rating;
    if (row.text !== r.text) change.text = r.text;
    Object.assign(change, replyChange(row, r));
    if (Object.keys(change).length) {
      await db.update(googleReviews).set(change).where(eq(googleReviews.id, row.id));
      updated++;
    }
  }
  const added = fresh.length ? (await db.insert(googleReviews).values(fresh).onConflictDoNothing({ target: googleReviews.externalId }).returning({ id: googleReviews.id })).length : 0;
  return { added, updated };
}

async function syncLocation(loc: LocationRow, token: string, wait: () => Promise<void>) {
  const branchId = loc.branchId!;
  const recent = Date.now() - RECENT_DAYS * DAY_MS;
  const from = loc.backfilledAt && loc.syncedAt ? new Date(Math.min(recent, loc.syncedAt.getTime() - DAY_MS)) : dayStart(`${Number(monthKey().slice(0, 4)) - 1}-01-01`);
  const imported: Imported[] = await db
    .select({ id: googleReviews.id, author: googleReviews.author, rating: googleReviews.rating, text: googleReviews.text, reviewedAt: googleReviews.reviewedAt })
    .from(googleReviews)
    .where(and(eq(googleReviews.branchId, branchId), isNull(googleReviews.gbpLocation)));
  let added = 0;
  let updated = 0;
  let pageToken = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const url = new URL(`https://mybusiness.googleapis.com/v4/${loc.account}/${loc.name}/reviews`);
    url.searchParams.set("pageSize", String(PAGE_SIZE));
    url.searchParams.set("orderBy", "updateTime desc");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    await wait();
    const page = await get<ReviewPage>(url, token);
    if (isFailed(page)) return { added, updated, error: page.failed };
    const reviews = page.reviews ?? [];
    const n = await storePage(loc, branchId, reviews, imported);
    added += n.added;
    updated += n.updated;
    if (i === 0 && typeof page.totalReviewCount === "number") {
      await db
        .update(branches)
        .set({
          gbpReviewCount: page.totalReviewCount,
          gbpRating: page.averageRating ?? null,
          gbpUpdatedAt: new Date(),
          ...(loc.mapsUrl ? { mapsUrl: sql`coalesce(${branches.mapsUrl}, ${loc.mapsUrl})` } : {}),
        })
        .where(eq(branches.id, branchId));
    }
    const last = reviews.at(-1)?.updateTime;
    pageToken = page.nextPageToken ?? "";
    if (!pageToken || (last && new Date(last) < from)) break;
  }
  return { added, updated, error: null };
}

const dueBefore = (since: Date) => and(isNotNull(gbpLocations.branchId), or(isNull(gbpLocations.syncedAt), lt(gbpLocations.syncedAt, since)));

/** Takes the location that waited longest, unless another run has it. */
async function claimNext(since: Date): Promise<LocationRow | null> {
  const next = db
    .select({ name: gbpLocations.name })
    .from(gbpLocations)
    .where(and(dueBefore(since), or(isNull(gbpLocations.claimedAt), lt(gbpLocations.claimedAt, new Date(Date.now() - CLAIM_MS)))))
    .orderBy(sql`${gbpLocations.syncedAt} asc nulls first`)
    .limit(1)
    .for("update", { skipLocked: true });
  const [row] = await db.update(gbpLocations).set({ claimedAt: new Date() }).where(inArray(gbpLocations.name, next)).returning();
  return row ?? null;
}

/**
 * Syncs every matched location last read before `since`, until done or `budgetMs` has passed.
 * `remaining` tells the caller to call again; finished locations are not read twice.
 */
export async function syncReviews({ since, budgetMs, refresh = false, gapMs = GAP_MS }: { since: Date; budgetMs: number; refresh?: boolean; gapMs?: number }): Promise<SyncResult> {
  const deadline = Date.now() + budgetMs;
  let added = 0, updated = 0, synced = 0, failed = 0;
  let stop: SyncStop | null = null;
  try {
    const token = await accessToken();
    const [{ n }] = await db.select({ n: count() }).from(gbpLocations);
    if (refresh || !n) await readLocations(token);
    const wait = pacer(gapMs);
    const worker = async () => {
      while (!stop && Date.now() < deadline) {
        const loc = await claimNext(since);
        if (!loc) return;
        try {
          const r = await syncLocation(loc, token, wait);
          added += r.added;
          updated += r.updated;
          if (r.error) failed++;
          else synced++;
          await db
            .update(gbpLocations)
            .set({ syncedAt: new Date(), claimedAt: null, lastError: r.error, ...(r.error ? {} : { backfilledAt: loc.backfilledAt ?? new Date() }) })
            .where(eq(gbpLocations.name, loc.name));
        } catch (e) {
          await db.update(gbpLocations).set({ claimedAt: null }).where(eq(gbpLocations.name, loc.name));
          if (!(e instanceof SyncStop)) throw e;
          stop ??= e;
        }
      }
    };
    const runs = await Promise.allSettled(Array.from({ length: WORKERS }, worker));
    const crash = runs.find((r) => r.status === "rejected");
    if (crash) throw crash.reason;
  } catch (e) {
    if (!(e instanceof SyncStop)) throw e;
    stop = e;
  }
  const [{ n: remaining }] = await db.select({ n: count() }).from(gbpLocations).where(dueBefore(since));
  const end = stop as SyncStop | null;
  const last: LastRun = { at: new Date().toISOString(), ok: !end, code: end?.code ?? "ok", detail: (end?.detail ?? "").slice(0, 400), added, updated };
  if (last.code !== "notConnected") await db.insert(appSettings).values({ key: SYNC_KEY, value: last }).onConflictDoUpdate({ target: appSettings.key, set: { value: last } });
  return { ...last, synced, failed, remaining };
}

export type SyncStatus = { connected: boolean; total: number; mapped: number; failed: number; syncedAt: string | null; stale: boolean; last: LastRun | null };

/** What the Google Reviews page shows about the connection. */
export async function syncStatus(): Promise<SyncStatus> {
  const [{ gbp }, [c], [setting]] = await Promise.all([
    getIntegrations(),
    db
      .select({
        total: count(),
        mapped: count(gbpLocations.branchId),
        failed: sql<number>`count(*) filter (where ${gbpLocations.branchId} is not null and ${gbpLocations.lastError} is not null)`.mapWith(Number),
        due: sql<number>`count(*) filter (where ${dueBefore(new Date(Date.now() - REVIEWS_STALE_MS))})`.mapWith(Number),
        syncedAt: sql<string | null>`max(${gbpLocations.syncedAt})`,
      })
      .from(gbpLocations),
    db.select().from(appSettings).where(eq(appSettings.key, SYNC_KEY)),
  ]);
  const last = (setting?.value as LastRun | undefined) ?? null;
  // After a failed run, wait as long as after a good one instead of trying on every page view.
  const rested = !last || last.ok || Date.now() - new Date(last.at).getTime() > REVIEWS_STALE_MS;
  return {
    connected: Boolean(gbp?.refreshToken),
    total: c.total,
    mapped: c.mapped,
    failed: c.failed,
    syncedAt: c.syncedAt ? new Date(c.syncedAt).toISOString() : null,
    stale: Boolean(gbp?.refreshToken) && rested && (c.total === 0 || c.due > 0),
    last,
  };
}

/** Branches whose reviews come from Google, so a CSV import must not add them a second time. */
export async function syncedBranchIds(): Promise<Set<string>> {
  const rows = await db.select({ id: gbpLocations.branchId }).from(gbpLocations).where(and(isNotNull(gbpLocations.branchId), isNotNull(gbpLocations.backfilledAt)));
  return new Set(rows.map((r) => r.id!));
}

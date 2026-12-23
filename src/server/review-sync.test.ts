/**
 * Tests for the Google Reviews sync (src/server/review-sync.ts): in-memory PGlite, fake Google.
 * Run: npm test
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";

process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
process.env.AUTH_SECRET = "test-secret";

type Mod = typeof import("./review-sync");
let m: Mod;
let dbMod: typeof import("@/db");
let orm: typeof import("drizzle-orm");
const branch: Record<string, string> = {};

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
type Rev = Record<string, unknown> & { reviewId: string; updateTime: string };
const rev = (id: string, days: number, over: Record<string, unknown> = {}): Rev => ({ reviewId: id, reviewer: { displayName: `Pasien ${id}` }, starRating: "FIVE", comment: `Ulasan ${id}`, createTime: ago(days), updateTime: ago(days), ...over });

/** What the fake Google holds, and what was asked of it. */
const google = {
  locations: [] as { name: string; title: string }[],
  reviews: {} as Record<string, Rev[]>,
  fail: null as null | ((url: URL) => Response | null),
  calls: [] as string[],
  puts: [] as string[],
  moderation: {} as { reviewReplyState?: string },
};
const err = (status: number, code: string, reason?: string) => Response.json({ error: { status: code, message: code, details: reason ? [{ reason }] : [] } }, { status });

globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  google.calls.push(url.hostname.split(".")[0] + url.pathname);
  if (init?.method === "PUT") google.puts.push(url.pathname);
  const failed = google.fail?.(url);
  if (failed) return failed;
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "token" });
  if (url.pathname === "/v1/accounts") return Response.json({ accounts: [{ name: "accounts/1" }, { name: "accounts/2" }] });
  // Both accounts list the same locations, as Google does for a personal account and a group.
  if (url.pathname.endsWith("/locations")) return Response.json({ locations: google.locations });
  const single = url.pathname.match(/^\/v4\/accounts\/1\/(locations\/\w+)\/reviews\/([^/]+)(\/reply)?$/);
  if (single) {
    const r = google.reviews[single[1]]?.find((x) => x.reviewId === single[2]);
    if (!r) return err(404, "NOT_FOUND");
    if (!single[3]) return Response.json(r);
    r.reviewReply = { ...JSON.parse(String(init?.body)), updateTime: new Date().toISOString(), ...google.moderation };
    return Response.json(r.reviewReply);
  }
  const name = url.pathname.match(/(locations\/\w+)\/reviews$/)?.[1];
  assert.ok(name, `unexpected call ${url}`);
  const list = [...(google.reviews[name] ?? [])].sort((a, b) => b.updateTime.localeCompare(a.updateTime));
  const at = Number(url.searchParams.get("pageToken") ?? 0);
  const size = Number(url.searchParams.get("pageSize"));
  return Response.json({ reviews: list.slice(at, at + size), averageRating: 4.8, totalReviewCount: list.length, ...(at + size < list.length ? { nextPageToken: String(at + size) } : {}) });
}) as typeof fetch;

const sync = (over: Partial<Parameters<Mod["syncReviews"]>[0]> = {}) => m.syncReviews({ since: new Date(), budgetMs: 20_000, gapMs: 0, ...over });
const rows = () => dbMod.db.select().from(dbMod.schema.googleReviews);
const one = async (externalId: string) => (await rows()).find((r) => r.externalId === externalId);
const reviewCalls = () => google.calls.filter((c) => c.endsWith("/reviews")).length;

before(async () => {
  dbMod = await import("@/db");
  orm = await import("drizzle-orm");
  m = await import("./review-sync");
  const { saveIntegrations } = await import("./integrations");
  const { seal } = await import("./secret-box");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { db, schema } = dbMod;
  await migrate(db, { migrationsFolder: "drizzle" });
  const added = await db
    .insert(schema.branches)
    .values([
      { code: "BTR", name: "Bintaro" },
      { code: "BKS", name: "Bekasi" },
      { code: "DPK", name: "Depok" },
    ])
    .returning();
  for (const b of added) branch[b.code] = b.id;
  await saveIntegrations({ gbp: { clientId: "x.apps.googleusercontent.com", clientSecret: seal("s"), secretHint: "", refreshToken: seal("r") } });
});

beforeEach(async () => {
  const { db, schema } = dbMod;
  await db.delete(schema.googleReviews);
  await db.delete(schema.gbpLocations);
  await db.delete(schema.appSettings).where(orm.eq(schema.appSettings.key, "gbpReviewSync"));
  Object.assign(google, {
    locations: [
      { name: "locations/btr", title: "Audy Dental Bintaro" },
      { name: "locations/bks", title: "Audy Dental Bekasi Galaxy" },
    ],
    reviews: {},
    fail: null,
    calls: [],
    puts: [],
    moderation: {},
  });
});

after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 10).unref();
});

describe("first sync", () => {
  test("matches locations by name and reads every page, once", async () => {
    google.reviews["locations/btr"] = Array.from({ length: 120 }, (_, i) => rev(`r${i}`, i));
    google.reviews["locations/bks"] = [rev("other", 1)];
    const r = await sync();
    assert.deepEqual([r.ok, r.added, r.synced, r.remaining], [true, 120, 1, 0]);
    assert.equal(reviewCalls(), 3);
    // "Bekasi Galaxy" is not certain: nothing comes in until an admin confirms it.
    assert.ok((await rows()).every((x) => x.branchId === branch.BTR));
    const views = await m.locationViews();
    assert.deepEqual([views[0].name, views[0].branchId, views[0].suggestedId], ["locations/bks", null, branch.BKS]);
    const [b] = await dbMod.db.select().from(dbMod.schema.branches).where(orm.eq(dbMod.schema.branches.id, branch.BTR));
    assert.deepEqual([b.gbpReviewCount, Math.round(b.gbpRating! * 10)], [120, 48]);
    const again = await sync();
    assert.deepEqual([again.added, again.updated], [0, 0]);
  });

  test("stops at 1 January of last year", async () => {
    google.reviews["locations/btr"] = Array.from({ length: 200 }, (_, i) => rev(`r${i}`, i < 50 ? 1 : 1200));
    await sync();
    assert.equal(reviewCalls(), 2);
  });

  test("stars, translations, replies and anonymous reviewers", async () => {
    google.reviews["locations/btr"] = [
      rev("a", 1, { starRating: "TWO", comment: "(Translated by Google) Slow\n\n(Original)\nLama", reviewer: { isAnonymous: true }, reviewReply: { comment: "Mohon maaf", updateTime: ago(0.5) } }),
      rev("b", 1, { comment: undefined }),
    ];
    await sync();
    const a = await one("a");
    assert.deepEqual([a?.rating, a?.text, a?.author, a?.reply, a?.appreciation, a?.complaintId], [2, "Lama", "Google user", "Mohon maaf", false, null]);
    const b = await one("b");
    assert.deepEqual([b?.text, b?.appreciation], ["", false]);
  });
});

describe("later syncs", () => {
  test("picks up edits, new replies and removed replies", async () => {
    const list = [rev("a", 3), rev("b", 4, { reviewReply: { comment: "Terima kasih", updateTime: ago(3) } })];
    google.reviews["locations/btr"] = list;
    await sync();
    list[0] = rev("a", 3, { starRating: "ONE", comment: "Berubah pikiran", updateTime: ago(0), reviewReply: { comment: "Maaf", updateTime: ago(0) } });
    delete list[1].reviewReply;
    list.push(rev("c", 0));
    const r = await sync();
    assert.deepEqual([r.added, r.updated], [1, 2]);
    const a = await one("a");
    assert.deepEqual([a?.rating, a?.text, a?.reply], [1, "Berubah pikiran", "Maaf"]);
    assert.equal((await one("b"))?.reply, null);
  });

  test("a reply saved in the app stays until Google has a newer one", async () => {
    const { db, schema } = dbMod;
    const [role] = await db.insert(schema.roles).values({ key: "k", name: "R", scope: "all", permissions: {} }).returning();
    const [me] = await db.insert(schema.users).values({ name: "Annisa", email: "a@test", passwordHash: "x", roleId: role.id, team: "patrel" }).returning();
    const list = [rev("a", 3), rev("b", 3, { reviewReply: { comment: "Lama", updateTime: ago(2) } })];
    google.reviews["locations/btr"] = list;
    await sync();
    await db.update(schema.googleReviews).set({ reply: "Dari aplikasi", repliedAt: new Date(Date.now() - DAY), repliedById: me.id });
    await sync();
    assert.deepEqual([(await one("a"))?.reply, (await one("b"))?.reply], ["Dari aplikasi", "Dari aplikasi"]);
    list[0].reviewReply = { comment: "Di Google", updateTime: ago(0) };
    await sync();
    assert.equal((await one("a"))?.reply, "Di Google");
  });

  test("only the recent reviews are read again", async () => {
    google.reviews["locations/btr"] = Array.from({ length: 200 }, (_, i) => rev(`r${i}`, i < 40 ? 1 : 90));
    await sync();
    assert.equal(reviewCalls(), 4);
    google.calls = [];
    await sync();
    assert.equal(reviewCalls(), 1);
  });
});

test("a review imported from CSV is taken over, not added twice", async () => {
  const { db, schema } = dbMod;
  await db.insert(schema.googleReviews).values([
    { externalId: "csv|1", branchId: branch.BTR, author: "pasien a", rating: 5, text: "Ulasan a", reviewedAt: new Date(ago(3)), ackMention: "drg. Sari" },
    { externalId: "csv|2", branchId: branch.BTR, author: "Pasien a", rating: 5, text: "Ulasan a", reviewedAt: new Date(ago(40)) },
    { externalId: "csv|3", branchId: branch.BKS, author: "Pasien a", rating: 5, text: "Ulasan a", reviewedAt: new Date(ago(3)) },
  ]);
  google.reviews["locations/btr"] = [rev("a", 3), rev("b", 3)];
  const r = await sync();
  assert.deepEqual([r.added, r.updated, (await rows()).length], [1, 1, 4]);
  assert.equal((await one("a"))?.ackMention, "drg. Sari");
  assert.deepEqual([...(await m.syncedBranchIds())], [branch.BTR]);
});

describe("matching by an admin", () => {
  test("changing the branch moves the reviews; two locations can swap; a taken branch is refused", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    google.reviews["locations/bks"] = [rev("b", 1)];
    await m.refreshLocations();
    assert.equal(await m.saveLocationBranches([{ name: "locations/bks", branchId: branch.BKS }]), "ok");
    await sync();
    assert.equal(await m.saveLocationBranches([{ name: "locations/bks", branchId: branch.BTR }]), "taken");
    assert.equal(await m.saveLocationBranches([{ name: "locations/bks", branchId: branch.BTR }, { name: "locations/btr", branchId: branch.BKS }]), "ok");
    assert.deepEqual([(await one("a"))?.branchId, (await one("b"))?.branchId], [branch.BKS, branch.BTR]);
    // "No branch" chosen by hand is not undone by the automatic matching.
    await m.saveLocationBranches([{ name: "locations/btr", branchId: null }]);
    await m.refreshLocations();
    assert.equal((await m.locationViews()).find((l) => l.name === "locations/btr")?.branchId, null);
  });
});

describe("problems", () => {
  test("reviews API switched off: stops, says so, and leaves the location for the next run", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    google.fail = (u) => (u.hostname === "mybusiness.googleapis.com" ? err(403, "PERMISSION_DENIED", "SERVICE_DISABLED") : null);
    const r = await sync();
    assert.deepEqual([r.ok, r.code, r.remaining], [false, "apiDisabled", 1]);
    const st = await m.syncStatus();
    assert.deepEqual([st.last?.code, st.stale, st.mapped, st.total], ["apiDisabled", false, 1, 2]);
    google.fail = null;
    assert.equal((await sync()).added, 1);
  });

  test("quota used up and a withdrawn token stop the run too", async () => {
    google.fail = (u) => (u.hostname === "mybusiness.googleapis.com" ? err(429, "RESOURCE_EXHAUSTED") : null);
    assert.equal((await sync()).code, "quotaZero");
    google.fail = (u) => (u.hostname === "oauth2.googleapis.com" ? Response.json({ error: "invalid_grant" }, { status: 400 }) : null);
    assert.equal((await sync()).code, "invalidGrant");
  });

  test("one unreadable location does not hold up the others", async () => {
    google.locations[1].title = "Audy Dental Bekasi";
    google.reviews["locations/btr"] = [rev("a", 1)];
    google.fail = (u) => (u.pathname.includes("locations/bks/reviews") ? err(403, "PERMISSION_DENIED") : null);
    const r = await sync();
    assert.deepEqual([r.ok, r.added, r.synced, r.failed, r.remaining], [true, 1, 1, 1, 0]);
    assert.equal((await m.syncStatus()).failed, 1);
  });

  test("two syncs at once read each location once", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await m.refreshLocations();
    google.calls = [];
    const since = new Date();
    const [x, y] = await Promise.all([sync({ since }), sync({ since })]);
    assert.deepEqual([x.added + y.added, reviewCalls()], [1, 1]);
  });

  test("a run without time left reports what remains", async () => {
    await m.refreshLocations();
    const r = await sync({ budgetMs: 0 });
    assert.deepEqual([r.ok, r.synced, r.remaining], [true, 0, 1]);
  });
});

describe("replies", () => {
  let userId: string;
  let reply: typeof import("./review-reply");
  let rules: typeof import("@/lib/reviews");
  before(async () => {
    const { db, schema } = dbMod;
    reply = await import("./review-reply");
    rules = await import("@/lib/reviews");
    const [role] = await db.insert(schema.roles).values({ key: "reply", name: "R", scope: "all", permissions: {} }).returning();
    [{ id: userId }] = await db.insert(schema.users).values({ name: "Dewi", email: "dewi@reply.test", passwordHash: "x", roleId: role.id }).returning();
  });
  const send = async (id: string, text: string) => reply.sendReply((await one(id))!, text, userId);
  const saveInApp = (id: string, text: string, at = new Date()) =>
    dbMod.db.update(dbMod.schema.googleReviews).set({ reply: text, repliedAt: at, repliedById: userId, replyState: null }).where(orm.eq(dbMod.schema.googleReviews.externalId, id));
  const atGoogle = (id: string) => (google.reviews["locations/btr"].find((r) => r.reviewId === id)?.reviewReply as { comment?: string } | undefined)?.comment;
  const state = async (id: string) => {
    const r = (await one(id))!;
    return [rules.replyState(r), rules.reviewStatus({ ...r, appreciation: false })];
  };

  test("a sent reply is at Google, counts as replied, and the next sync leaves it alone", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await sync();
    assert.deepEqual(await state("a"), [null, "noreply"]);
    assert.deepEqual(await send("a", "Terima kasih"), { ok: true, already: false });
    assert.deepEqual([atGoogle("a"), google.puts], ["Terima kasih", ["/v4/accounts/1/locations/btr/reviews/a/reply"]]);
    assert.deepEqual(await state("a"), ["google", "replied"]);
    assert.equal((await sync()).updated, 0);
    assert.equal((await one("a"))?.repliedById, userId);
  });

  test("a reply written in Google Maps meanwhile is shown, never overwritten", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await sync();
    google.reviews["locations/btr"][0].reviewReply = { comment: "Dari Maps", updateTime: ago(0) };
    assert.deepEqual(await send("a", "Dari aplikasi"), { ok: false, code: "replied" });
    assert.deepEqual([atGoogle("a"), google.puts.length, (await one("a"))?.reply, (await one("a"))?.repliedById], ["Dari Maps", 0, "Dari Maps", null]);
  });

  test("a reply that only exists in the app is open until it is at Google, and a sync never sends it", async () => {
    google.reviews["locations/btr"] = [rev("a", 1), rev("b", 1), rev("c", 1)];
    await sync();
    for (const id of ["a", "b", "c"]) await saveInApp(id, "Mohon  maaf\nya");
    await sync();
    assert.deepEqual([google.puts.length, await state("a")], [0, ["unsent", "noreply"]]);
    // Pasted by hand earlier than it was saved here: the sync recognises it.
    google.reviews["locations/btr"][0].reviewReply = { comment: "Mohon maaf ya", updateTime: ago(0.5) };
    await sync();
    assert.deepEqual([await state("a"), (await one("a"))?.repliedById], [["google", "replied"], userId]);
    // Pasted by hand and not synced yet: found when someone presses send.
    google.reviews["locations/btr"][1].reviewReply = { comment: "Mohon maaf ya", updateTime: ago(0) };
    assert.deepEqual([await send("b", "Mohon maaf ya"), google.puts.length], [{ ok: true, already: true }, 0]);
    assert.deepEqual([await send("c", "Mohon maaf ya"), google.puts.length], [{ ok: true, already: false }, 1]);
  });

  test("a reply Google rejects is open again and can be replaced", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await sync();
    google.moderation = { reviewReplyState: "PENDING" };
    await send("a", "Hubungi 0800");
    assert.deepEqual(await state("a"), ["pending", "replied"]);
    Object.assign(google.reviews["locations/btr"][0].reviewReply as object, { reviewReplyState: "REJECTED" });
    await sync();
    assert.deepEqual(await state("a"), ["rejected", "noreply"]);
    google.moderation = { reviewReplyState: "APPROVED" };
    assert.deepEqual(await send("a", "Terima kasih"), { ok: true, already: false });
    assert.deepEqual([atGoogle("a"), await state("a")], ["Terima kasih", ["google", "replied"]]);
  });

  test("Google's list may lag behind a reply just sent; a reply removed in Google Maps goes", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await sync();
    await send("a", "Terima kasih");
    delete google.reviews["locations/btr"][0].reviewReply;
    await sync();
    assert.equal((await one("a"))?.reply, "Terima kasih");
    await dbMod.db.update(dbMod.schema.googleReviews).set({ repliedAt: new Date(Date.now() - 2 * 3_600_000) });
    await sync();
    assert.deepEqual([(await one("a"))?.reply, await state("a")], [null, [null, "noreply"]]);
  });

  test("nothing is stored as replied when Google does not take it", async () => {
    google.reviews["locations/btr"] = [rev("a", 1)];
    await sync();
    const put = (r: Response) => (u: URL) => (u.pathname.endsWith("/reply") ? r : null);
    google.fail = put(err(403, "PERMISSION_DENIED"));
    assert.deepEqual(await send("a", "x"), { ok: false, code: "denied" });
    google.fail = put(err(400, "INVALID_ARGUMENT"));
    assert.deepEqual(await send("a", "x"), { ok: false, code: "refused", reason: "HTTP 400 · INVALID_ARGUMENT" });
    google.fail = (u) => (u.hostname === "oauth2.googleapis.com" ? Response.json({ error: "invalid_grant" }, { status: 400 }) : null);
    assert.deepEqual(await send("a", "x"), { ok: false, code: "connection", reason: "invalidGrant" });
    google.fail = (u) => {
      if (u.pathname.endsWith("/reply")) throw new Error("socket hang up");
      return null;
    };
    assert.deepEqual(await send("a", "x"), { ok: false, code: "connection", reason: "network" });
    google.fail = null;
    google.reviews["locations/btr"] = [];
    assert.deepEqual(await send("a", "x"), { ok: false, code: "gone" });
    assert.deepEqual(await state("a"), [null, "noreply"]);
  });

  test("a branch without a connection keeps the reply by hand; open template parts are found", async () => {
    const r = { reply: "x", repliedById: userId, gbpLocation: null, replyState: null };
    assert.equal(rules.replyState(r), "local");
    assert.equal(rules.reviewStatus({ ...r, complaintId: null, text: "u", ackAt: null, appreciation: false }), "replied");
    assert.deepEqual(rules.unfilled("Halo [NAMA], di {cabang} pukul 10 [1] :)"), ["[NAMA]", "{cabang}"]);
  });
});

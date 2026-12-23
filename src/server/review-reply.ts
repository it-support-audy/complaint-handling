import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { originalText } from "@/lib/gbp";
import { sameText } from "@/lib/reviews";
import { call, classify, isState, type GoogleError } from "./integrations";
import { SyncStop, accessToken, moderation, type GoogleReply, type GoogleReview, type SyncCode } from "./review-sync";

const { gbpLocations, googleReviews } = schema;

export type SendResult =
  /** `already`: Google had this very reply (pasted by hand, or an earlier try that did arrive). */
  | { ok: true; already: boolean }
  | { ok: false; code: "replied" | "gone" | "denied" }
  | { ok: false; code: "refused"; reason: string }
  | { ok: false; code: "connection"; reason: SyncCode };

type Answer<T> = { status: number; body: T; error: null } | { status: number; body: null; error: ReturnType<typeof classify> };

/** One request; problems of the whole connection throw SyncStop. */
async function ask<T>(url: string, token: string, init: RequestInit = {}): Promise<Answer<T>> {
  const r = await call(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  if (isState(r)) throw new SyncStop(r.code, r.detail);
  if (r.res.ok) return { status: r.res.status, body: r.body as T, error: null };
  const error = classify(r.res.status, r.body as GoogleError);
  if (error.code === "apiDisabled" || error.code === "quotaZero") throw new SyncStop(error.code, error.detail);
  return { status: r.res.status, body: null, error };
}

/**
 * Publishes a reply on Google. The review is read first, for two reasons: a reply someone wrote in
 * Google Maps is never overwritten, and trying again after a lost connection cannot do harm.
 * The reply is stored only once Google has accepted it.
 */
export async function sendReply(review: typeof googleReviews.$inferSelect, text: string, userId: string): Promise<SendResult> {
  const store = (v: Partial<typeof googleReviews.$inferInsert>) => db.update(googleReviews).set(v).where(eq(googleReviews.id, review.id));
  const at = (r: GoogleReply) => new Date(r.updateTime ?? Date.now());
  try {
    const [loc] = review.gbpLocation ? await db.select().from(gbpLocations).where(eq(gbpLocations.name, review.gbpLocation)) : [];
    if (!loc || !review.externalId) throw new SyncStop("notConnected");
    const token = await accessToken();
    const url = `https://mybusiness.googleapis.com/v4/${loc.account}/${loc.name}/reviews/${encodeURIComponent(review.externalId)}`;

    const now = await ask<GoogleReview>(url, token);
    if (now.error) return now.status === 404 ? { ok: false, code: "gone" } : now.status === 401 || now.status === 403 ? { ok: false, code: "denied" } : { ok: false, code: "refused", reason: now.error.detail };
    const shown = now.body.reviewReply;
    const shownText = originalText(shown?.comment);
    // Only a reply of ours that Google rejected may be replaced: nobody can see that one.
    const replaceable = review.replyState === "rejected" && sameText(shownText, review.reply ?? "");
    if (shown && shownText && !replaceable) {
      const same = sameText(shownText, text);
      await store({ reply: shownText, repliedAt: at(shown), repliedById: same ? userId : null, replyState: moderation(shown) ?? (same ? "sent" : null) });
      return same ? { ok: true, already: true } : { ok: false, code: "replied" };
    }

    const sent = await ask<GoogleReply>(`${url}/reply`, token, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comment: text }) });
    if (sent.error) return [401, 403, 404].includes(sent.status) ? { ok: false, code: "denied" } : { ok: false, code: "refused", reason: sent.error.detail };
    await store({ reply: text, repliedAt: at(sent.body), repliedById: userId, replyState: moderation(sent.body) ?? "sent" });
    return { ok: true, already: false };
  } catch (e) {
    if (e instanceof SyncStop) return { ok: false, code: "connection", reason: e.code };
    throw e;
  }
}

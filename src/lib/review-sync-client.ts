import type { SyncResult } from "@/server/review-sync";

export type SyncProgress = { ok: boolean; error: string | null; detail: string; added: number; updated: number; failed: number; remaining: number };

/** Text key for a stopped sync. The reviews API is a separate switch that "Test connection" does not cover. */
export const syncErrorKey = (code: string) => (code === "notConnected" ? "integ.errNotConnected" : code === "apiDisabled" ? "reviews.syncApiOff" : `integ.code.${code}`);

/**
 * Runs a Google Reviews sync from the browser. One call works for about 40 seconds; the first sync
 * of many branches takes several, so calls are repeated while each one still gets further.
 */
export async function runReviewSync(manual: boolean, onProgress?: (p: SyncProgress) => void): Promise<SyncProgress> {
  const sum: SyncProgress = { ok: true, error: null, detail: "", added: 0, updated: 0, failed: 0, remaining: 0 };
  let body: { now?: true; since?: string } = manual ? { now: true } : {};
  for (let i = 0; i < 30; i++) {
    let r: (SyncResult & { since: string }) | { error: string };
    try {
      const res = await fetch("/api/reviews/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      r = await res.json();
    } catch {
      return { ...sum, ok: false, error: "reviews.syncErr" };
    }
    if ("error" in r) return { ...sum, ok: false, error: r.error };
    sum.added += r.added;
    sum.updated += r.updated;
    sum.failed += r.failed;
    sum.remaining = r.remaining;
    if (!r.ok) return { ...sum, ok: false, error: syncErrorKey(r.code), detail: r.detail };
    onProgress?.({ ...sum });
    // Nothing left, or the rest is being read by another run.
    if (!r.remaining || !(r.synced + r.failed)) break;
    if (manual) body = { since: r.since };
  }
  return sum;
}

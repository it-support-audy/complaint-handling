import { revalidatePath } from "next/cache";
import { can, canSyncReviews } from "@/lib/rbac";
import { REVIEWS_STALE_MS, syncReviews } from "@/server/review-sync";
import { getCurrentUser } from "@/server/session";
import { logError } from "@/server/log";

export const maxDuration = 300;

/**
 * Pulls new Google reviews. A route and not a server action, because actions of one page run one
 * after another: saving a reply would have to wait for the sync.
 *  - `{}`: automatic, reads locations that are stale.
 *  - `{ now: true }`: started by hand, reads every location again.
 *  - `{ since }`: continues a run that had locations `remaining`, with the `since` of its answer.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const perms = user?.role.permissions;
  if (!perms || !(can(perms, "reviews", "V") || can(perms, "integGbp", "V"))) return Response.json({ error: "common.forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { now?: unknown; since?: unknown } | null;
  let since = new Date(Date.now() - REVIEWS_STALE_MS);
  if (body?.now || body?.since !== undefined) {
    if (!canSyncReviews(perms)) return Response.json({ error: "common.forbidden" }, { status: 403 });
    const at = body.now ? new Date() : new Date(typeof body.since === "string" ? body.since : NaN);
    if (Number.isNaN(at.getTime())) return Response.json({ error: "common.failed" }, { status: 400 });
    since = new Date(Math.min(at.getTime(), Date.now()));
  }
  try {
    const { detail, ...r } = await syncReviews({ since, budgetMs: 40_000 });
    if (r.added || r.updated) revalidatePath("/reviews");
    // Google's own words can name the project; only the people who manage the connection see them.
    return Response.json({ ...r, since: since.toISOString(), detail: can(perms, "integGbp", "V") ? detail : "" });
  } catch (e) {
    logError("reviews sync", e);
    return Response.json({ error: "common.failed" }, { status: 500 });
  }
}

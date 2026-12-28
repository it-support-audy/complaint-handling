import { revalidatePath } from "next/cache";
import { can } from "@/lib/rbac";
import { getCurrentUser } from "@/server/session";
import { logError } from "@/server/log";
import { SHEET_STALE_MS } from "@/server/survey-sheet";
import { syncWorkbooks } from "@/server/survey-workbook";

export const maxDuration = 120;

/**
 * Reads the connected survey spreadsheets for up to 40 seconds. A route and not a server action,
 * because actions of one page run one after another: saving a label would have to wait for it.
 *  - `{}`: automatic, spreadsheets that are stale, recent answers only.
 *  - `{ mode: "full" }`: started by hand, every answer again.
 *  - `{ mode: "rest" }`: continues while the answer before had something `left`.
 */
export async function POST(request: Request) {
  const perms = (await getCurrentUser())?.role.permissions;
  if (!perms || !can(perms, "surveySheet", "V")) return Response.json({ error: "common.forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { mode?: unknown } | null;
  const mode = body?.mode === "full" || body?.mode === "rest" ? body.mode : "auto";
  try {
    const r = await syncWorkbooks(mode, 40_000, mode === "auto" ? SHEET_STALE_MS : 0);
    if (r.added || r.updated) revalidatePath("/surveys");
    return Response.json(r);
  } catch (e) {
    logError("surveys sync", e);
    return Response.json({ error: "common.failed" }, { status: 500 });
  }
}

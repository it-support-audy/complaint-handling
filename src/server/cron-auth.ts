import { timingSafeEqual } from "node:crypto";
import { logError } from "./log";

/** Runs a job for Vercel Cron and answers with its result; the call is refused without the right secret. */
export async function cronJob(request: Request, name: string, run: () => Promise<object>): Promise<Response> {
  const denied = cronDenied(request);
  if (denied) return denied;
  try {
    return Response.json(await run());
  } catch (e) {
    logError(`cron ${name}`, e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}

/**
 * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; without CRON_SECRET the jobs are off.
 * Returns the refusal, or null when the call may go on.
 */
function cronDenied(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return new Response("CRON_SECRET is not set", { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
  return null;
}

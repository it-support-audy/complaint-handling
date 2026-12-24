import { cronDenied } from "@/server/cron-auth";
import { moveFiles, relocateFiles } from "@/server/drive";
import { sendSlaReminders } from "@/server/sla-reminders";

export const maxDuration = 300;

/** SLA reminders, called by Vercel Cron (see vercel.json); then files that did not reach Google Drive are tried again. */
export async function GET(request: Request) {
  const denied = cronDenied(request);
  if (denied) return denied;
  const sla = await sendSlaReminders();
  const files = await moveFiles({ budgetMs: 120_000 });
  const old = await relocateFiles(60_000);
  return Response.json({ ...sla, files: files ? { moved: files.moved, left: files.left } : null, relocated: old ? { moved: old.moved, left: old.left } : null });
}

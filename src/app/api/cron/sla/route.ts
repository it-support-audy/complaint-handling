import { cronDenied } from "@/server/cron-auth";
import { sendSlaReminders } from "@/server/sla-reminders";

/** SLA reminders, called by Vercel Cron (see vercel.json). */
export async function GET(request: Request) {
  return cronDenied(request) ?? Response.json(await sendSlaReminders());
}

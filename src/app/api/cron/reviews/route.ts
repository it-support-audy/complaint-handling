import { cronJob } from "@/server/cron-auth";
import { syncReviews } from "@/server/review-sync";

export const maxDuration = 300;

/** Daily Google Reviews sync, called by Vercel Cron (see vercel.json). Also picks up new locations. */
export async function GET(request: Request) {
  return cronJob(request, "reviews", () => syncReviews({ since: new Date(), budgetMs: 220_000, refresh: true }));
}

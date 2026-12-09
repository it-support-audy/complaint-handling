import { csvResponse } from "@/lib/csv";
import { can } from "@/lib/rbac";
import { REVIEW_COLUMNS } from "@/lib/reviews";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "reviews", "C")) return new Response("Forbidden", { status: 403 });
  return csvResponse("template-google-review.csv", [REVIEW_COLUMNS.map((c) => c.title)]);
}

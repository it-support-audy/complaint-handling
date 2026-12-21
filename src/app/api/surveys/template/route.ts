import { csvResponse } from "@/lib/csv";
import { can } from "@/lib/rbac";
import { SURVEY_COLUMNS } from "@/lib/survey";
import { getCurrentUser } from "@/server/session";

/** Empty CSV with the column titles the survey import understands. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !can(user.role.permissions, "surveySheet", "C")) return new Response("Forbidden", { status: 403 });
  return csvResponse("template-survei.csv", [SURVEY_COLUMNS.map((c) => c.title)]);
}

import { and, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import { jakartaDay } from "@/lib/domain";

/** Users with a leave entry that covers the given day (default today, Jakarta). */
export async function onLeaveIds(day = jakartaDay()): Promise<Set<string>> {
  const { userLeaves } = schema;
  const rows = await db
    .selectDistinct({ userId: userLeaves.userId })
    .from(userLeaves)
    .where(and(lte(userLeaves.fromDate, day), gte(userLeaves.toDate, day)));
  return new Set(rows.map((r) => r.userId));
}

export type Emergency = { name: string; wa: string };

/** Emergency contact shown with out-of-office warnings (set by SPV Patrel on the profile page). */
export async function getEmergency(): Promise<Emergency | null> {
  const { appSettings } = schema;
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "patrelEmergency"));
  const v = row?.value as Partial<Emergency> | undefined;
  return v?.name && v?.wa ? { name: String(v.name), wa: String(v.wa) } : null;
}

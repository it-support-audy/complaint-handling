import { and, gte, lt, notInArray, sql, type AnyColumn } from "drizzle-orm";
import { dayStart, shiftDay, type InsightWindow } from "@/lib/period";

export type DateWindow = Pick<InsightWindow, "from" | "to" | "exDays" | "exMonths">;

/** Condition for a timestamp column: inside the date filter (Jakarta days), without the days and months left out. */
export function inWindow(col: AnyColumn, w: DateWindow) {
  const part = (name: "dow" | "month") => sql<number>`extract(${sql.raw(name)} from ${col} at time zone 'Asia/Jakarta')::int`;
  return and(
    gte(col, dayStart(w.from)),
    lt(col, dayStart(shiftDay(w.to, 1))),
    w.exDays.length ? notInArray(part("dow"), w.exDays) : undefined,
    w.exMonths.length ? notInArray(part("month"), w.exMonths) : undefined,
  );
}

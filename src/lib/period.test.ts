import assert from "node:assert/strict";
import { test } from "node:test";
import { queryOf, readBranches } from "./branch-filter";
import { dashboardWindow, insightParams, insightWindow, previousWindow, raportWindow, surveyInWindow, windowLabel, windowMonths } from "./period";

const TODAY = "2026-12-28";
const days = (sp: Record<string, string>, fallback = {}) => {
  const w = insightWindow(sp, TODAY, fallback);
  return [w.per, w.from, w.to, w.exMonths.join(",")].join(" ").trim();
};

test("without a period in the address the page's own default counts", () => {
  assert.equal(days({}), "month 2026-12-01 2026-12-28");
  assert.equal(days({ b: "x" }, { per: "pmonth" }), "pmonth 2026-11-01 2026-11-30");
  assert.equal(days({}, { per: "rel", n: "3", u: "month", cur: "1" }), "rel 2026-10-01 2026-12-28");
  assert.equal(days({ per: "7d" }, { per: "pmonth" }), "7d 2026-12-22 2026-12-28");
  assert.equal(days({ per: "quarter" }), "quarter 2026-10-01 2026-12-28");
});

test("links from before the date filter still open the same period", () => {
  assert.equal(days({ y: "2026", m: "10" }), "range 2026-10-01 2026-10-31");
  assert.equal(days({ y: "2026", m: "9,10" }, { per: "all" }), "range 2026-09-01 2026-10-31");
  assert.equal(days({ y: "2026", m: "1,2,6" }), "range 2026-01-01 2026-06-30 3,4,5");
  assert.equal(days({ y: "2026", m: "12" }, { per: "pmonth" }), "month 2026-12-01 2026-12-28");
  assert.equal(days({ y: "2026", m: "all" }), "year 2026-01-01 2026-12-28");
  assert.equal(days({ y: "2025", m: "all" }), "range 2025-01-01 2025-12-31");
  assert.equal(days({ month: "2026-02" }, { per: "pmonth" }), "range 2026-02-01 2026-02-28");
  assert.equal(days({ period: "year" }), "year 2026-01-01 2026-12-28");
  assert.equal(days({ period: "custom", from: "2026-03-05", to: "2026-03-09" }), "range 2026-03-05 2026-03-09");
  assert.equal(days({ period: "3m" }), "rel 2026-10-01 2026-12-28");
  // A new choice wins from what is left of an older link.
  assert.equal(days({ per: "today", y: "2026", m: "3" }), "today 2026-12-28 2026-12-28");
});

test("a period written to the address is read back the same", () => {
  for (const sp of [{ per: "p3m" }, { per: "range", from: "2026-02-03", to: "2026-05-06", xd: "0,6", xm: "4" }, { per: "rel", n: "2", u: "week", cur: "0" }, { per: "quarter" }]) {
    const w = insightWindow(sp, TODAY);
    assert.deepEqual(insightWindow(Object.fromEntries(new URLSearchParams(insightParams(w))), TODAY), w);
  }
});

test("Raport Clinic always covers whole months", () => {
  const r = (sp: Record<string, string>) => {
    const w = raportWindow(sp, TODAY);
    return `${w.per} ${w.from} ${w.to} ${windowMonths(w).join(",")}`;
  };
  assert.equal(r({}), "pmonth 2026-11-01 2026-11-30 2026-11");
  assert.equal(r({ per: "7d", xd: "0" }), "range 2026-12-01 2026-12-28 2026-12");
  assert.equal(r({ per: "range", from: "2026-08-20", to: "2026-10-02", xm: "9" }), "range 2026-08-01 2026-10-31 2026-08,2026-10");
  assert.equal(r({ y: "2026", m: "3" }), "range 2026-03-01 2026-03-31 2026-03");
  assert.equal(windowMonths(raportWindow({ per: "month", xm: "12" }, TODAY)).length, 1);
});

test("the Dashboard shows every complaint until a period is chosen", () => {
  assert.equal(dashboardWindow({}, TODAY).limit, undefined);
  assert.equal(dashboardWindow({ xm: "1" }, TODAY).limit?.exMonths[0], 1);
  assert.equal(dashboardWindow({ per: "today" }, TODAY).limit?.from, TODAY);
});

test("period before, file names, and survey answers of part of a month", () => {
  assert.deepEqual(previousWindow(insightWindow({}, TODAY)), { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(windowLabel({ from: "2026-10-01", to: "2026-10-31" }), "2026-10");
  assert.equal(windowLabel({ from: "2026-10-01", to: "2026-10-30" }), "2026-10-01_2026-10-30");
  assert.equal(windowLabel({ from: "2026-10-05", to: "2026-10-05" }), "2026-10-05");
  const answer = { month: "2026-11", at: new Date("2026-11-20T02:00:00Z") };
  assert.equal(surveyInWindow(insightWindow({ per: "pmonth" }, TODAY), answer, TODAY), true);
  assert.equal(surveyInWindow(insightWindow({ per: "range", from: "2026-11-01", to: "2026-11-15" }, TODAY), answer, TODAY), false);
});

test("branches the user may not see are ignored", () => {
  const all = ["a", "b", "c"];
  assert.deepEqual(readBranches({ b: "b,x" }, all), { ids: ["b"], picked: ["b"] });
  assert.deepEqual(readBranches({ branch: "c" }, all).picked, ["c"]);
  assert.deepEqual(readBranches({ b: "x" }, all), { ids: all, picked: undefined });
  assert.equal(readBranches({ b: "a,b,c" }, all).picked, undefined);
  assert.equal(queryOf({ a: "", b: undefined, c: 0, d: 2, e: "x y" }), "d=2&e=x+y");
});

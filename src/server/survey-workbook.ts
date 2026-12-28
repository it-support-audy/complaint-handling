import { createHash } from "node:crypto";
import { and, eq, gte, inArray, like, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { monthKey, monthRange, shiftMonth } from "@/lib/period";
import { branchMatcher, formColumns, isRecapTab, nameKey, readTab, tabMonth, tabTitle, type TabRow } from "@/lib/survey-tabs";
import { askGoogle } from "./google-api";
import { classify, getIntegrations, isState, saveIntegrations, type GoogleError, type TestState } from "./integrations";
import { open, seal } from "./secret-box";

/**
 * Copies survey answers from Google spreadsheets with one tab per branch, for a month or for a year.
 *  - The month an answer counts for is that of its timestamp (WIB), whatever the tab is called.
 *  - Any number of spreadsheets can be connected (one per year, one per month, …). They are read with
 *    the Google account connected in Integrations, so they never have to be shared by link.
 *  - Answers are copied into the database and stay there: a row, a tab, the spreadsheet or the
 *    connection going away never removes anything here.
 *  - An answer is recognised by branch and time of answering, so reading it again, from another
 *    spreadsheet or after an earlier CSV import, updates it instead of adding it twice.
 */

const { appSettings, branches, surveyBatches, surveyResponses } = schema;

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const PREFIX = "surveyWorkbook:";
const NAMES_KEY = "surveyTabNames";
/** Tabs per request, and requests at a time. */
const TABS = 20;
const PARALLEL = 3;
/** Tabs whose title names no month, such as one tab for a whole year. They are read in parts: "?1", "?2", … */
const NO_MONTH = "?";
export const SKIP_TAB = "skip";

export type Workbook = {
  id: string;
  title: string;
  byUserId: string;
  connectedAt: string;
  syncedAt: string | null;
  lastAdded: number;
  /** Text key of what went wrong last time. */
  lastError: string | null;
  /** Answers per group of tabs (month in the title, or a part of the tabs without one) as read last time; one that is not in here was never read. */
  counts: Record<string, number>;
  /** Months the answers of each group were given in. */
  months?: Record<string, string[]>;
  /** Groups that still have to be read (again). */
  pending: string[];
  /** Tabs without a month of which every answer was stored once; after that only recent ones are compared. */
  whole?: string[];
  /** Last time nothing was left to read. */
  okAt?: string;
  /** Tabs with answers of an unknown branch: name → months. */
  unknown: Record<string, string[]>;
};

/** The id in a link to a spreadsheet, or null. "Publish to web" links (/d/e/…) have no usable id. */
export function workbookId(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && u.hostname === "docs.google.com" ? (u.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,200})(\/|$)/)?.[1] ?? null) : null;
  } catch {
    return null;
  }
}

/* ---------------- Settings ---------------- */

export async function listWorkbooks(): Promise<Workbook[]> {
  const rows = await db.select().from(appSettings).where(like(appSettings.key, `${PREFIX}%`));
  return rows.map((r) => r.value as Workbook).sort((a, b) => b.connectedAt.localeCompare(a.connectedAt));
}
async function getWorkbook(id: string): Promise<Workbook | null> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, PREFIX + id));
  return (row?.value as Workbook | undefined) ?? null;
}
/** Changes a connected workbook; one that was disconnected meanwhile stays gone. */
async function patchWorkbook(id: string, change: (w: Workbook) => Partial<Workbook>) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(appSettings).where(eq(appSettings.key, PREFIX + id)).for("update");
    if (!row) return;
    const w = row.value as Workbook;
    await tx.update(appSettings).set({ value: { ...w, ...change(w) } }).where(eq(appSettings.key, PREFIX + id));
  });
}
/** Ends the connection only. Every answer that was read stays. */
export async function removeWorkbook(id: string): Promise<Workbook | null> {
  const [row] = await db.delete(appSettings).where(eq(appSettings.key, PREFIX + id)).returning();
  return (row?.value as Workbook | undefined) ?? null;
}

async function tabNames(): Promise<Record<string, string>> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, NAMES_KEY));
  return (row?.value as Record<string, string> | undefined) ?? {};
}
/** Remembers which branch a tab name means (or that it is to be skipped), for every spreadsheet and month. */
export async function nameTab(name: string, branchId: string) {
  const value = { ...(await tabNames()), [nameKey(name)]: branchId };
  await db.insert(appSettings).values({ key: NAMES_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  for (const w of await listWorkbooks()) {
    await patchWorkbook(w.id, (now) => {
      const same = Object.keys(now.unknown).filter((n) => nameKey(n) === nameKey(name));
      const months = same.flatMap((n) => now.unknown[n]);
      return {
        unknown: Object.fromEntries(Object.entries(now.unknown).filter(([n]) => !same.includes(n))),
        pending: branchId === SKIP_TAB ? now.pending : [...new Set([...now.pending, ...months])],
      };
    });
  }
}

/* ---------------- Google ---------------- */

function explain(status: number, body: unknown): TestState {
  const c = classify(status, body as GoogleError);
  if (/insufficient.*scope/i.test(c.detail)) return { ...c, code: "sheetsScope" };
  // An Excel file kept in Drive opens in Google Sheets but cannot be read by programs.
  if (/not supported for this document/i.test(c.detail)) return { ...c, code: "sheetsExcel" };
  return c;
}
const ask = <T>(refresh: string, path: string) => askGoogle<T>(refresh, `${API}/${path}`, { signal: AbortSignal.timeout(30_000) }, explain);

/** What the page says about a Google error; "denied" here means that this account may not open the file. */
const errorKey = (r: TestState | { missing: true }) => ("missing" in r || r.code === "denied" ? "survey.bookMissing" : `integ.code.${r.code}`);

export async function sheetsAccount(): Promise<{ refresh: string; email: string | null } | null> {
  const { sheets } = await getIntegrations();
  const refresh = open(sheets?.refreshToken);
  return refresh ? { refresh, email: sheets?.email ?? null } : null;
}

/** Asks for a spreadsheet that does not exist: "not found" proves that the API is on and the permission was given. */
async function probe(refresh: string): Promise<TestState> {
  const r = await ask(refresh, `${"0".repeat(44)}?fields=spreadsheetId`);
  if (isState(r) && r.code !== "denied") return r;
  return { ok: true, code: "ok", detail: "", at: new Date().toISOString() };
}

export async function connectSheets(refreshToken: string, email: string | undefined): Promise<TestState> {
  const test = await probe(refreshToken);
  const s = await getIntegrations();
  await saveIntegrations({ ...s, sheets: { refreshToken: seal(refreshToken), email, connectedAt: test.at, test } });
  return test;
}

export async function checkSheets(): Promise<TestState | null> {
  const account = await sheetsAccount();
  if (!account) return null;
  const test = await probe(account.refresh);
  const s = await getIntegrations();
  await saveIntegrations({ ...s, sheets: { ...s.sheets, test } });
  return test;
}

type Book = { title: string; tabs: string[] };
async function readBook(refresh: string, id: string): Promise<Book | { error: string }> {
  // Hidden tabs count too: past months are usually hidden.
  const r = await ask<{ properties?: { title?: string }; sheets?: { properties?: { title?: string; sheetType?: string } }[] }>(refresh, `${id}?fields=properties.title,sheets.properties(title,sheetType)`);
  if (!("body" in r)) return { error: errorKey(r) };
  const tabs = (r.body.sheets ?? []).filter((s) => (s.properties?.sheetType ?? "GRID") === "GRID").map((s) => s.properties?.title ?? "");
  return { title: r.body.properties?.title ?? "Google Sheets", tabs: tabs.filter(Boolean) };
}

const quoted = (title: string) => `'${title.replace(/'/g, "''")}'`;
/** Cells of several tabs, in the order asked for. */
async function readTabs(refresh: string, id: string, tabs: string[], rows = ""): Promise<unknown[][][] | { error: string }> {
  const parts: string[][] = [];
  for (let i = 0; i < tabs.length; i += TABS) parts.push(tabs.slice(i, i + TABS));
  const out: unknown[][][] = [];
  for (let i = 0; i < parts.length; i += PARALLEL) {
    const got = await Promise.all(
      parts.slice(i, i + PARALLEL).map((part) => {
        const q = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER", fields: "valueRanges.values" });
        part.forEach((t) => q.append("ranges", quoted(t) + rows));
        return ask<{ valueRanges?: { values?: unknown[][] }[] }>(refresh, `${id}/values:batchGet?${q}`);
      }),
    );
    for (const [j, r] of got.entries()) {
      if (!("body" in r)) return { error: errorKey(r) };
      parts[i + j].forEach((_, k) => out.push(r.body.valueRanges?.[k]?.values ?? []));
    }
  }
  return out;
}

/* ---------------- Sync ---------------- */

type Answer = TabRow & { branchId: string; month: string };
type Stored = Pick<typeof surveyResponses.$inferSelect, "id" | "batchId" | "branchId" | "month" | "submittedAt" | "scores" | "doctorName" | "comment" | "awareness" | "respondentName" | "respondentPhone" | "tag" | "aspect">;
const TEXTS = ["doctorName", "comment", "awareness", "respondentName", "respondentPhone"] as const;

/** Adds new answers and brings known ones up to date. Labels given in the app are never replaced. */
async function store(answers: Answer[], batchName: string, byUserId: string): Promise<{ added: number; updated: number }> {
  if (!answers.length) return { added: 0, updated: 0 };
  const times = answers.map((a) => a.submittedAt.getTime()).sort((a, b) => a - b);
  const have: Stored[] = await db
    .select({
      id: surveyResponses.id,
      batchId: surveyResponses.batchId,
      branchId: surveyResponses.branchId,
      month: surveyResponses.month,
      submittedAt: surveyResponses.submittedAt,
      scores: surveyResponses.scores,
      doctorName: surveyResponses.doctorName,
      comment: surveyResponses.comment,
      awareness: surveyResponses.awareness,
      respondentName: surveyResponses.respondentName,
      respondentPhone: surveyResponses.respondentPhone,
      tag: surveyResponses.tag,
      aspect: surveyResponses.aspect,
    })
    .from(surveyResponses)
    .where(
      and(
        inArray(surveyResponses.branchId, [...new Set(answers.map((a) => a.branchId))]),
        gte(surveyResponses.submittedAt, new Date(times[0] - 1000)),
        lte(surveyResponses.submittedAt, new Date(times[times.length - 1] + 1000)),
      ),
    );
  const exact = new Map(have.map((h) => [`${h.branchId} ${h.submittedAt.getTime()}`, h]));
  // CSV files show times without the fraction of a second.
  const whole = new Map(have.filter((h) => h.submittedAt.getTime() % 1000 === 0).map((h) => [`${h.branchId} ${h.submittedAt.getTime()}`, h]));
  const used = new Set<string>();
  const find = (a: Answer) => {
    const t = a.submittedAt.getTime();
    const sec = Math.floor(t / 1000) * 1000;
    // Without a fraction there is nothing to round: one second later is another patient.
    const hit = exact.get(`${a.branchId} ${t}`) ?? (t % 1000 ? (whole.get(`${a.branchId} ${sec}`) ?? whole.get(`${a.branchId} ${sec + 1000}`)) : undefined);
    return hit && !used.has(hit.id) ? hit : undefined;
  };
  const fresh = new Map<string, Answer>();
  const changed: Stored[] = [];
  for (const a of answers) {
    const h = find(a);
    if (!h) {
      fresh.set(createHash("sha256").update(`form\u001f${a.branchId}\u001f${a.submittedAt.getTime()}`).digest("hex").slice(0, 40), a);
      continue;
    }
    used.add(h.id);
    const next: Stored = { ...h, scores: { ...h.scores, ...a.scores } };
    next.month = a.month;
    // An emptied cell does not erase what is stored.
    for (const k of TEXTS) next[k] = a[k] ?? h[k];
    if (!h.tag) Object.assign(next, { tag: a.tag, aspect: a.tag ? a.aspect : h.aspect });
    else if (h.tag === a.tag) next.aspect = h.aspect ?? a.aspect;
    if (next.month !== h.month || Object.keys(next.scores).some((u) => next.scores[u] !== h.scores[u]) || [...TEXTS, "tag" as const, "aspect" as const].some((k) => next[k] !== h[k])) changed.push(next);
  }
  let added = 0;
  await db.transaction(async (tx) => {
    // Two pages reading the same month at once must share one entry in the import list.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${batchName}))`);
    const byMonth = new Map<string, [string, Answer][]>();
    for (const e of fresh) byMonth.set(e[1].month, [...(byMonth.get(e[1].month) ?? []), e]);
    for (const [month, list] of byMonth) {
      let [batch] = await tx.select({ id: surveyBatches.id }).from(surveyBatches).where(and(eq(surveyBatches.month, month), eq(surveyBatches.fileName, batchName)));
      if (!batch) [batch] = await tx.insert(surveyBatches).values({ month, fileName: batchName, rowCount: 0, importedById: byUserId }).returning({ id: surveyBatches.id });
      let n = 0;
      for (let i = 0; i < list.length; i += 500) {
        const rows = list.slice(i, i + 500).map(([sourceKey, a]) => ({ ...a, sourceKey, batchId: batch.id }));
        n += (await tx.insert(surveyResponses).values(rows).onConflictDoNothing({ target: surveyResponses.sourceKey }).returning({ id: surveyResponses.id })).length;
      }
      await tx.update(surveyBatches).set({ rowCount: sql`${surveyBatches.rowCount} + ${n}`, importedAt: new Date() }).where(eq(surveyBatches.id, batch.id));
      added += n;
    }
    for (let i = 0; i < changed.length; i += 500) {
      await tx
        .insert(surveyResponses)
        .values(changed.slice(i, i + 500))
        .onConflictDoUpdate({
          target: surveyResponses.id,
          set: {
            month: sql`excluded.month`,
            scores: sql`excluded.scores`,
            doctorName: sql`excluded.doctor_name`,
            comment: sql`excluded.comment`,
            awareness: sql`excluded.awareness`,
            respondentName: sql`excluded.respondent_name`,
            respondentPhone: sql`excluded.respondent_phone`,
            // Someone may have labelled the answer while this was running.
            tag: sql`coalesce(${surveyResponses.tag}, excluded.tag)`,
            aspect: sql`case when ${surveyResponses.tag} is null or ${surveyResponses.tag} = excluded.tag then coalesce(${surveyResponses.aspect}, excluded.aspect) else ${surveyResponses.aspect} end`,
          },
        });
    }
  });
  return { added, updated: changed.length };
}

export type BookSync = { ok: true; added: number; updated: number; left: number } | { ok: false; error: string };

/**
 * Reads one spreadsheet, newest month first, until `budgetMs` is used up; `left` groups of tabs are
 * read by the next call.
 *  - auto: this month, last month, what was never read, and the recent answers in tabs of a whole year.
 *  - full: every answer again.
 *  - rest: only what an earlier call left.
 */
export async function syncWorkbook(id: string, mode: "auto" | "full" | "rest", budgetMs: number): Promise<BookSync> {
  const deadline = Date.now() + budgetMs;
  const w = await getWorkbook(id);
  if (!w) return { ok: true, added: 0, updated: 0, left: 0 };
  const stop = async (error: string): Promise<BookSync> => {
    await patchWorkbook(id, () => ({ lastError: error, syncedAt: new Date().toISOString() }));
    return { ok: false, error };
  };
  const account = await sheetsAccount();
  if (!account) return stop("survey.bookNoAccount");
  const book = await readBook(account.refresh, id);
  if ("error" in book) return stop(book.error);

  const all = await db.select({ id: branches.id, name: branches.name }).from(branches);
  const ids = new Set(all.map((b) => b.id));
  const branchOf = branchMatcher(all, await tabNames());
  const groups = new Map<string, { tab: string; branchId: string }[]>();
  const strange: string[] = [];
  for (const tab of book.tabs) {
    if (isRecapTab(tab)) continue;
    const branchId = branchOf(tabTitle(tab).name);
    if (branchId === SKIP_TAB) continue;
    if (!branchId || !ids.has(branchId)) {
      strange.push(tab);
      continue;
    }
    const key = tabMonth(tab, book.title) ?? NO_MONTH;
    groups.set(key, [...(groups.get(key) ?? []), { tab, branchId }]);
  }
  const yearly = groups.get(NO_MONTH) ?? [];
  groups.delete(NO_MONTH);
  for (let i = 0; i < yearly.length; i += TABS) groups.set(`${NO_MONTH}${i / TABS + 1}`, yearly.slice(i, i + TABS));
  let unknown = w.unknown;
  if (mode !== "rest" || !w.syncedAt) {
    const heads = await readTabs(account.refresh, id, strange, "!1:1");
    if ("error" in heads) return stop(heads.error);
    unknown = {};
    strange.forEach((tab, i) => {
      if (!formColumns(heads[i][0] ?? [])) return;
      const name = tabTitle(tab).name;
      unknown[name] = [...new Set([...(unknown[name] ?? []), tabMonth(tab, book.title) ?? NO_MONTH])];
    });
  }

  const isYearly = (key: string) => key.startsWith(NO_MONTH);
  // Counted from the last run that got everything, so a connection that was broken for months misses nothing.
  const recent = shiftMonth(monthKey(w.okAt ? new Date(w.okAt) : undefined), -1);
  const whole = new Set(mode === "full" ? [] : w.whole);
  const due = [...groups.keys()]
    .filter((m) => w.pending.includes(m) || (isYearly(m) && w.pending.includes(NO_MONTH)) || (mode === "full" ? true : mode === "auto" ? isYearly(m) || m >= recent || !(m in w.counts) : false))
    .sort()
    .reverse();
  const current = <T,>(o: Record<string, T> = {}) => Object.fromEntries(Object.entries(o).filter(([k]) => !isYearly(k) || groups.has(k)));
  await patchWorkbook(id, (now) => ({ title: book.title, unknown, pending: due, whole: [...whole], counts: current(now.counts), months: current(now.months) }));
  let added = 0;
  let updated = 0;
  let left = due.length;
  for (const month of due) {
    if (Date.now() > deadline) break;
    const tabs = groups.get(month)!;
    const values = await readTabs(account.refresh, id, tabs.map((t) => t.tab));
    if ("error" in values) return stop(values.error);
    const answers = tabs.flatMap(({ tab, branchId }, i) => (readTab(values[i])?.rows ?? []).map((r) => ({ ...r, branchId, month: monthKey(r.submittedAt), tab })));
    // A year is tens of thousands of answers: once stored, the older ones are left alone until "full".
    const news = isYearly(month) ? answers.filter((a) => !whole.has(a.tab) || a.submittedAt >= monthRange(recent)[0]) : answers;
    const r = await store(news, `${book.title} · Google Sheets`.slice(0, 200), w.byUserId);
    added += r.added;
    updated += r.updated;
    left--;
    await patchWorkbook(id, (now) => ({
      counts: { ...now.counts, [month]: answers.length },
      months: { ...now.months, [month]: [...new Set(answers.map((a) => a.month))].sort() },
      pending: now.pending.filter((m) => m !== month),
      whole: isYearly(month) ? [...new Set([...(now.whole ?? []), ...tabs.map((t) => t.tab)])] : now.whole,
    }));
  }
  await patchWorkbook(id, (now) => ({ syncedAt: new Date().toISOString(), ...(left ? {} : { okAt: new Date().toISOString() }), lastError: null, lastAdded: mode === "rest" ? now.lastAdded + added : added }));
  return { ok: true, added, updated, left };
}

/** Connects a spreadsheet and starts reading it. One that this account cannot open is not saved. */
export async function connectWorkbook(id: string, byUserId: string, budgetMs: number): Promise<BookSync & { title?: string }> {
  const account = await sheetsAccount();
  if (!account) return { ok: false, error: "survey.bookNoAccount" };
  const book = await readBook(account.refresh, id);
  if ("error" in book) return { ok: false, error: book.error };
  const value: Workbook = { id, title: book.title, byUserId, connectedAt: new Date().toISOString(), syncedAt: null, lastAdded: 0, lastError: null, counts: {}, pending: [], unknown: {} };
  await db.insert(appSettings).values({ key: PREFIX + id, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
  const r = await syncWorkbook(id, "auto", budgetMs);
  return { ...r, title: book.title };
}

/** Every connected spreadsheet in turn. `staleMs`: leave out those read more recently than this. */
export async function syncWorkbooks(mode: "auto" | "full" | "rest", budgetMs: number, staleMs = 0): Promise<{ added: number; updated: number; left: number; error: string | null }> {
  const deadline = Date.now() + budgetMs;
  const sum = { added: 0, updated: 0, left: 0, error: null as string | null };
  const due = (await listWorkbooks()).filter((w) => (mode === "rest" ? w.pending.length : !staleMs || w.pending.length || !w.syncedAt || Date.now() - new Date(w.syncedAt).getTime() > staleMs));
  // Marked first, so that several open pages do not all read at once. "Everything" is noted for the calls that follow.
  for (const w of due) await patchWorkbook(w.id, (now) => ({ ...(mode === "auto" ? { syncedAt: new Date().toISOString() } : {}), ...(mode === "full" ? { pending: [...new Set([...now.pending, ...Object.keys(now.counts)])], whole: [] } : {}) }));
  for (const w of due) {
    if (Date.now() > deadline) {
      sum.left++;
      continue;
    }
    const r = await syncWorkbook(w.id, mode, deadline - Date.now());
    if (!r.ok) sum.error ??= r.error;
    else {
      sum.added += r.added;
      sum.updated += r.updated;
      sum.left += r.left;
    }
  }
  return sum;
}

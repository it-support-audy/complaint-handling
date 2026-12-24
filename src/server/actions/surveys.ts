"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { parseCsv } from "@/lib/csv";
import { MONTH_RE } from "@/lib/period";
import { ASPECT_NAMES, SURVEY_TAGS } from "@/lib/survey";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { actionUser } from "@/server/session";
import { SHEET_STALE_MS, listSheetSettings, parseSurveyRows, saveSheetSetting, sheetCsvUrl, syncSurveySheet, type SheetSetting } from "@/server/survey-sheet";
import { SKIP_TAB, connectWorkbook, nameTab, removeWorkbook, workbookId } from "@/server/survey-workbook";

const { branches, surveyBatches, surveyResponses } = schema;
const MAX_CSV = 3_000_000;

export async function importSurveyAction(
  month: string,
  fileName: string,
  text: string,
): Promise<ActionResult<{ imported: number; skipped: number; unknown: string[] }>> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "C");
    if (!MONTH_RE.test(month) || text.length > MAX_CSV) return fail("survey.errFile");
    const rows = parseCsv(text);
    if (rows.length < 2) return fail("survey.errEmpty");
    const parsed = await parseSurveyRows(rows.slice(0, 5001), month);
    if (!parsed.ok) return fail(parsed.error);
    // A CSV import has no row identity: the fingerprint is only for sheet sync.
    const values = parsed.values.map((v) => ({ ...v, sourceKey: null }));
    if (!values.length) return fail("survey.errNoRows");
    await db.transaction(async (tx) => {
      const [batch] = await tx
        .insert(surveyBatches)
        .values({ month, fileName: fileName.slice(0, 200), rowCount: values.length, importedById: me.id })
        .returning({ id: surveyBatches.id });
      for (let i = 0; i < values.length; i += 500) {
        await tx.insert(surveyResponses).values(values.slice(i, i + 500).map((v) => ({ ...v, batchId: batch.id })));
      }
    });
    await audit(me, "import", "survey", month, { fileName, rows: values.length, skipped: parsed.skipped });
    revalidatePath("/surveys");
    return { ok: true, imported: values.length, skipped: parsed.skipped, unknown: parsed.unknown };
  });
}

/**
 * Connects (or, with an empty link, disconnects) a Google Sheet of the survey form and syncs it once.
 * Without a branch it is the shared sheet (rows matched by the branch column); with a branch it is
 * that branch's own sheet and every row lands in that branch, so nothing can be misplaced.
 */
export async function connectSurveySheetAction(url: string, branchId: string | null = null): Promise<ActionResult<{ added: number }>> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "C");
    const raw = z.string().trim().max(1000).parse(url);
    const branch = branchId ? z.uuid().parse(branchId) : null;
    if (branch && !(await branchesForUser(me)).some((b) => b.id === branch)) return fail("common.forbidden");
    if (!raw) {
      await saveSheetSetting(null, branch);
      await audit(me, "delete", "survey_sheet", branch);
      revalidatePath("/surveys");
      return { ok: true, added: 0 };
    }
    const csvUrl = sheetCsvUrl(raw);
    if (!csvUrl) return fail("survey.sheetErrUrl");
    const setting: SheetSetting = { branchId: branch, url: raw, csvUrl, byUserId: me.id, syncedAt: null, lastAdded: 0, lastError: null };
    const res = await syncSurveySheet(setting);
    if (!res.ok) return fail(res.error);
    await saveSheetSetting({ ...setting, syncedAt: new Date().toISOString(), lastAdded: res.added });
    await audit(me, "connect", "survey_sheet", branch, { added: res.added });
    revalidatePath("/surveys");
    return { ok: true, added: res.added };
  });
}

/** Connects a spreadsheet with one tab per branch and reads for up to 25 seconds; the page goes on with the `left` months. */
export async function connectWorkbookAction(url: string): Promise<ActionResult<{ added: number; left: number }>> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "C");
    const id = workbookId(z.string().max(1000).parse(url));
    if (!id) return fail("survey.sheetErrUrl");
    const r = await connectWorkbook(id, me.id, 25_000);
    if (!r.ok) return fail(r.error);
    await audit(me, "connect", "survey_workbook", id, { title: r.title, added: r.added });
    revalidatePath("/surveys");
    return { ok: true, added: r.added, left: r.left };
  });
}

/** Ends the connection of a spreadsheet. The answers that were read stay in the app. */
export async function disconnectWorkbookAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "C");
    const w = await removeWorkbook(z.string().max(200).parse(id));
    if (w) await audit(me, "disconnect", "survey_workbook", w.id, { title: w.title, counts: w.counts });
    revalidatePath("/surveys");
    return { ok: true };
  });
}

/** Says which branch a tab name means, or that such tabs are to be left out. */
export async function nameTabAction(name: string, branchId: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "C");
    const v = z.object({ name: z.string().trim().min(1).max(200), branchId: z.union([z.literal(SKIP_TAB), z.uuid()]) }).parse({ name, branchId });
    if (v.branchId !== SKIP_TAB && !(await db.select({ id: branches.id }).from(branches).where(eq(branches.id, v.branchId))).length) return fail("common.forbidden");
    await nameTab(v.name, v.branchId);
    await audit(me, "update", "survey_tab_name", v.name, { branchId: v.branchId });
    revalidatePath("/surveys");
    return { ok: true };
  });
}

/** Pulls new rows from every connected sheet; without `force` only the ones whose last sync is stale. */
export async function syncSurveySheetAction(force: boolean): Promise<ActionResult<{ added: number; ran: boolean }>> {
  return guarded(async () => {
    await actionUser("surveySheet", "V");
    const due = (await listSheetSettings()).filter((s) => force || !s.syncedAt || Date.now() - new Date(s.syncedAt).getTime() >= SHEET_STALE_MS);
    if (!due.length) return { ok: true, added: 0, ran: false };
    // Mark first so that several open pages do not all sync at once.
    await Promise.all(due.map((s) => saveSheetSetting({ ...s, syncedAt: new Date().toISOString() })));
    const results = await Promise.all(
      due.map(async (s) => {
        const res = await syncSurveySheet(s);
        await saveSheetSetting({ ...s, syncedAt: new Date().toISOString(), lastAdded: res.ok ? res.added : 0, lastError: res.ok ? null : res.error });
        return res;
      }),
    );
    const added = results.reduce((n, r) => n + (r.ok ? r.added : 0), 0);
    if (added) revalidatePath("/surveys");
    const failed = results.find((r) => !r.ok);
    if (failed && !failed.ok) return fail(failed.error);
    return { ok: true, added, ran: true };
  });
}

export async function deleteSurveyBatchAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("surveySheet", "E");
    await db.delete(surveyBatches).where(eq(surveyBatches.id, z.uuid().parse(id)));
    await audit(me, "delete", "survey_batch", id);
    revalidatePath("/surveys");
    return { ok: true };
  });
}

/** Responses in branches the user may see. */
async function ownResponse(meId: Parameters<typeof branchesForUser>[0], id: string) {
  const allowed = (await branchesForUser(meId)).map((b) => b.id);
  if (!allowed.length) return null;
  const [r] = await db
    .select()
    .from(surveyResponses)
    .where(and(eq(surveyResponses.id, z.uuid().parse(id)), inArray(surveyResponses.branchId, allowed)));
  return r ?? null;
}

export async function tagSurveyAction(id: string, tag: string, mentioned: string, aspect = ""): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("surveyAnswers", "E");
    const v = z
      .object({ tag: z.union([z.literal(""), z.enum(SURVEY_TAGS)]), mentioned: z.string().trim().max(120), aspect: z.string().trim().max(60) })
      .parse({ tag, mentioned, aspect });
    if (v.aspect && !ASPECT_NAMES.includes(v.aspect)) return fail("survey.errAspect");
    const r = await ownResponse(me, id);
    if (!r) return fail("common.forbidden");
    const labelled = v.tag.startsWith("apr") || v.tag.startsWith("msk");
    await db
      .update(surveyResponses)
      .set({ tag: v.tag || null, aspect: labelled ? v.aspect || null : null, mentionedName: v.tag.startsWith("apr") ? v.mentioned || null : null })
      .where(eq(surveyResponses.id, r.id));
    revalidatePath("/surveys");
    return { ok: true };
  });
}


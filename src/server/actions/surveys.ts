"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { parseCsv } from "@/lib/csv";
import { MONTH_RE, monthKey } from "@/lib/period";
import { ASPECT_NAMES, SURVEY_LOW, SURVEY_TAGS, minScore } from "@/lib/survey";
import { createComplaintRecord } from "@/server/complaint-service";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { actionUser } from "@/server/session";
import { SHEET_STALE_MS, getSheetSetting, parseSurveyRows, saveSheetSetting, sheetCsvUrl, syncSurveySheet, type SheetSetting } from "@/server/survey-sheet";

const { surveyBatches, surveyResponses } = schema;
const MAX_CSV = 3_000_000;

export async function importSurveyAction(
  month: string,
  fileName: string,
  text: string,
): Promise<ActionResult<{ imported: number; skipped: number; unknown: string[] }>> {
  return guarded(async () => {
    const me = await actionUser("survey", "C");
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

/** Connects (or, with an empty link, disconnects) the Google Sheet the survey form writes to, and syncs it once. */
export async function connectSurveySheetAction(url: string): Promise<ActionResult<{ added: number }>> {
  return guarded(async () => {
    const me = await actionUser("survey", "C");
    const raw = z.string().trim().max(1000).parse(url);
    if (!raw) {
      await saveSheetSetting(null);
      await audit(me, "delete", "survey_sheet", null);
      revalidatePath("/surveys");
      return { ok: true, added: 0 };
    }
    const csvUrl = sheetCsvUrl(raw);
    if (!csvUrl) return fail("survey.sheetErrUrl");
    const setting: SheetSetting = { url: raw, csvUrl, byUserId: me.id, syncedAt: null, lastAdded: 0, lastError: null };
    const res = await syncSurveySheet(setting);
    if (!res.ok) return fail(res.error);
    await saveSheetSetting({ ...setting, syncedAt: new Date().toISOString(), lastAdded: res.added });
    await audit(me, "connect", "survey_sheet", null, { added: res.added });
    revalidatePath("/surveys");
    return { ok: true, added: res.added };
  });
}

/** Pulls new rows from the connected sheet; without `force` only when the last sync is stale. */
export async function syncSurveySheetAction(force: boolean): Promise<ActionResult<{ added: number; ran: boolean }>> {
  return guarded(async () => {
    await actionUser("survey", "V");
    const setting = await getSheetSetting();
    if (!setting) return { ok: true, added: 0, ran: false };
    if (!force && setting.syncedAt && Date.now() - new Date(setting.syncedAt).getTime() < SHEET_STALE_MS) return { ok: true, added: 0, ran: false };
    // Mark first so that several open pages do not all sync at once.
    await saveSheetSetting({ ...setting, syncedAt: new Date().toISOString() });
    const res = await syncSurveySheet(setting);
    await saveSheetSetting({ ...setting, syncedAt: new Date().toISOString(), lastAdded: res.ok ? res.added : 0, lastError: res.ok ? null : res.error });
    if (!res.ok) return fail(res.error);
    if (res.added) revalidatePath("/surveys");
    return { ok: true, added: res.added, ran: true };
  });
}

export async function deleteSurveyBatchAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("survey", "E");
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
    const me = await actionUser("survey", "E");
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

/** "Rise as complaint": opens a case for a low-score response. */
export async function raiseSurveyAction(id: string): Promise<ActionResult<{ code: string }>> {
  return guarded(async () => {
    const me = await actionUser("survey", "E");
    await actionUser("log", "C");
    const r = await ownResponse(me, id);
    if (!r) return fail("common.forbidden");
    if (r.complaintId) return fail("survey.errRaised");
    const low = minScore(r.scores);
    if (low === null || low > SURVEY_LOW) return fail("survey.errNotLow");
    const lowUnits = Object.entries(r.scores)
      .filter(([, n]) => n <= SURVEY_LOW)
      .map(([u]) => u);
    const clinical = lowUnits.some((u) => u === "dentist" || u === "nurse" || u === "result");
    const { t } = await getI18n();
    const unitText = lowUnits.map((u) => `${t(`survey.unit.${u}`)} ${r.scores[u]}`).join(", ");
    const text = [
      `${t("survey.title")} ${monthKey(r.submittedAt)} · ${t("survey.k2")}: ${unitText}`,
      r.doctorName ? `${t("history.thDoctor")}: ${r.doctorName}` : "",
      r.comment ? `${t("survey.comment")}: ${r.comment}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const { id: complaintId, code } = await createComplaintRecord({
      source: "survey",
      category: clinical ? "clinical" : "ops",
      severity: "mild",
      priority: "medium",
      summary: (r.comment?.split("\n")[0] || `${t("survey.k2")}: ${unitText}`).slice(0, 140),
      chronology: null,
      chronologyText: text,
      branchId: r.branchId,
      treatmentDate: null,
      patient: { name: r.respondentName || "Responden survei", phone: r.respondentPhone, mrNumber: null },
      extraMemberIds: [],
      createdById: me.id,
    });
    await db.update(surveyResponses).set({ complaintId }).where(eq(surveyResponses.id, r.id));
    await audit(me, "raise", "survey", r.id, { code });
    revalidatePath("/surveys");
    revalidatePath("/", "layout");
    return { ok: true, code };
  });
}

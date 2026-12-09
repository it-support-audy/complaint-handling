"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { parseCsv, parseDateCell } from "@/lib/csv";
import { MONTH_RE, monthKey } from "@/lib/period";
import { SURVEY_LOW, SURVEY_TAGS, SURVEY_UNITS, matchColumns, minScore } from "@/lib/survey";
import { createComplaintRecord } from "@/server/complaint-service";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { actionUser } from "@/server/session";

const { surveyBatches, surveyResponses, branches } = schema;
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
    const col = matchColumns(rows[0]);
    if (col.branch < 0) return fail("survey.errBranchCol");
    const all = await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches);
    const byKey = new Map<string, string>();
    for (const b of all) {
      byKey.set(b.name.trim().toLowerCase(), b.id);
      byKey.set(b.code.trim().toLowerCase(), b.id);
    }
    const unknown = new Set<string>();
    let skipped = 0;
    const cell = (r: string[], k: string) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
    const values: (typeof surveyResponses.$inferInsert)[] = [];
    for (const r of rows.slice(1, 5001)) {
      const branchName = cell(r, "branch");
      const branchId = byKey.get(branchName.toLowerCase());
      if (!branchId) {
        if (branchName) unknown.add(branchName);
        skipped++;
        continue;
      }
      const scores: Record<string, number> = {};
      for (const u of SURVEY_UNITS) {
        const n = Number(cell(r, u).replace(",", "."));
        if (n >= 1 && n <= 5) scores[u] = Math.round(n * 100) / 100;
      }
      if (!Object.keys(scores).length) {
        skipped++;
        continue;
      }
      const rec = Number(cell(r, "recommend"));
      values.push({
        batchId: "",
        branchId,
        month,
        submittedAt: parseDateCell(cell(r, "timestamp")) ?? new Date(),
        doctorName: cell(r, "doctor").slice(0, 120) || null,
        specialist: cell(r, "specialist").slice(0, 40) || null,
        scores,
        recommend: cell(r, "recommend") !== "" && rec >= 0 && rec <= 10 ? Math.round(rec) : null,
        awareness: cell(r, "awareness").slice(0, 120) || null,
        comment: cell(r, "comment").slice(0, 4000) || null,
        respondentName: cell(r, "name").slice(0, 120) || null,
        respondentPhone: cell(r, "phone").slice(0, 40) || null,
      });
    }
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
    await audit(me, "import", "survey", month, { fileName, rows: values.length, skipped });
    revalidatePath("/surveys");
    return { ok: true, imported: values.length, skipped, unknown: [...unknown].slice(0, 10) };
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

export async function tagSurveyAction(id: string, tag: string, mentioned: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("survey", "E");
    const v = z.object({ tag: z.union([z.literal(""), z.enum(SURVEY_TAGS)]), mentioned: z.string().trim().max(120) }).parse({ tag, mentioned });
    const r = await ownResponse(me, id);
    if (!r) return fail("common.forbidden");
    await db
      .update(surveyResponses)
      .set({ tag: v.tag || null, mentionedName: v.tag.startsWith("apr") ? v.mentioned || null : null })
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

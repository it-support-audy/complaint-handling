"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { readSheet } from "read-excel-file/universal-single-thread";
import { z } from "zod";
import { db, schema } from "@/db";
import { headerKey, parseCsv } from "@/lib/csv";
import { MONTH_RE } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { readRespondents, sheetBranch } from "@/lib/raport-file";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { raportRows } from "@/server/raport";
import { actionUser } from "@/server/session";

const { raportInputs, perfNotes, surveySamples, completions, sopViolations, notifications, branches, users, complaints, complaintPosts, auditLog } = schema;
const uuid = z.uuid();
const month = z.string().regex(MONTH_RE);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Number of patients who responded, typed in the Raport table; null goes back to the survey answers. */
export async function setPatientsAction(branchId: string, m: string, value: number | null): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("raportTable", "E");
    const v = z.object({ branchId: uuid, m: month, value: z.number().int().min(0).max(100_000).nullable() }).parse({ branchId, m, value });
    if (!(await branchesForUser(me)).some((b) => b.id === v.branchId)) return fail("common.forbidden");
    await db
      .insert(raportInputs)
      .values({ branchId: v.branchId, month: v.m, total: v.value, updatedById: me.id })
      .onConflictDoUpdate({ target: [raportInputs.branchId, raportInputs.month], set: { total: v.value, updatedById: me.id } });
    revalidatePath("/raport");
    return { ok: true };
  });
}

export type PatientsImport = {
  imported: number;
  /** Names that are not one of the user's branches. */
  unknown: string[];
  /** Branches of which the sheet has another number of complaints than the app; the app's number counts. */
  differ: { name: string; sheet: number; app: number }[];
};

/** Import of the number of respondents per branch for a month, from .xlsx or .csv (`file`). */
export async function importPatientsAction(m: string, form: FormData): Promise<ActionResult<PatientsImport>> {
  return guarded(async () => {
    const me = await actionUser("raportTable", "E");
    const mm = month.parse(m);
    const file = form.get("file");
    if (!(file instanceof File) || file.size > 900_000) return fail("raport.errFile");
    const rows = await tableOf(file);
    if (!rows) return fail("raport.errFile");
    const list = readRespondents(rows);
    if (!list) return fail("raport.errCols");
    const allowed = await branchesForUser(me);
    const find = sheetBranch(allowed);
    const totals = new Map<string, number>();
    const complaintsOf = new Map<string, number>();
    const unknown: string[] = [];
    for (const r of list) {
      const id = find(r.branch);
      if (!id) unknown.push(r.branch.slice(0, 80));
      else if (r.responded !== null) {
        totals.set(id, r.responded);
        if (r.complaints !== null) complaintsOf.set(id, r.complaints);
      }
    }
    if (totals.size)
      await db
        .insert(raportInputs)
        .values([...totals].map(([branchId, total]) => ({ branchId, month: mm, total, updatedById: me.id })))
        .onConflictDoUpdate({ target: [raportInputs.branchId, raportInputs.month], set: { total: sql`excluded.total`, updatedById: me.id } });
    const now = complaintsOf.size ? await raportRows(mm, [...complaintsOf.keys()]) : [];
    const differ = now
      .map((r) => ({ name: r.name, sheet: complaintsOf.get(r.id)!, app: r.complaints }))
      .filter((r) => r.sheet !== r.app)
      .sort((x, y) => x.name.localeCompare(y.name));
    await audit(me, "import", "raport_patients", mm, { imported: totals.size, skipped: list.length - totals.size });
    revalidatePath("/raport");
    return { ok: true, imported: totals.size, unknown, differ };
  });
}

/** Cells of the first sheet of an .xlsx, or of a .csv; null when the file cannot be read. */
async function tableOf(file: File): Promise<unknown[][] | null> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  // .xlsx is a zip ("PK"); the old .xls starts with D0 CF.
  if (head[0] === 0xd0 && head[1] === 0xcf) return null;
  if (head[0] !== 0x50 || head[1] !== 0x4b) return parseCsv(await file.text());
  try {
    return await readSheet(file);
  } catch {
    return null;
  }
}

/** Sends every branch SPV, PIC and Area Manager a notification that the raport is ready. */
export async function notifyRaportAction(m: string, summaries: { branchId: string; text: string }[]): Promise<ActionResult<{ sent: number }>> {
  return guarded(async () => {
    const me = await actionUser("raportTable", "E");
    const mm = month.parse(m);
    const list = z.array(z.object({ branchId: uuid, text: z.string().max(200) })).max(500).parse(summaries);
    const allowed = new Set((await branchesForUser(me)).map((b) => b.id));
    const ids = list.filter((s) => allowed.has(s.branchId)).map((s) => s.branchId);
    if (!ids.length) return { ok: true, sent: 0 };
    const rows = await db.select({ id: branches.id, spv: branches.spvUserId, pic: branches.picUserId, am: branches.amUserId }).from(branches).where(inArray(branches.id, ids));
    const values: (typeof notifications.$inferInsert)[] = [];
    for (const b of rows) {
      const text = `Raport ${mm} · ${list.find((s) => s.branchId === b.id)?.text ?? ""}`;
      for (const uid of new Set([b.spv, b.pic, b.am].filter((x): x is string => Boolean(x)))) values.push({ userId: uid, kind: "report", actorId: me.id, note: text });
    }
    if (values.length) await db.insert(notifications).values(values);
    await audit(me, "notify", "raport", mm, { branches: ids.length, people: values.length });
    return { ok: true, sent: values.length };
  });
}

export async function savePerfNoteAction(userId: string, m: string, note: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("perfTeam", "E");
    const v = z.object({ userId: uuid, m: month, note: z.string().trim().max(1000) }).parse({ userId, m, note });
    if (!v.note) await db.delete(perfNotes).where(and(eq(perfNotes.userId, v.userId), eq(perfNotes.month, v.m)));
    else
      await db
        .insert(perfNotes)
        .values({ userId: v.userId, month: v.m, note: v.note, updatedById: me.id })
        .onConflictDoUpdate({ target: [perfNotes.userId, perfNotes.month], set: { note: v.note, updatedById: me.id } });
    revalidatePath("/performance");
    return { ok: true };
  });
}

/** Daily survey sample per Patrel member (stored in `sent`; the month-to-date total is summed from it). */
export async function saveSamplesAction(d: string, rows: { userId: string; sample: number }[]): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("perfDaily", "E");
    const dd = day.parse(d);
    const list = z.array(z.object({ userId: uuid, sample: z.number().int().min(0).max(100_000) })).max(200).parse(rows);
    const patrel = new Set((await db.select({ id: users.id }).from(users).where(eq(users.team, "patrel"))).map((u) => u.id));
    for (const r of list.filter((x) => patrel.has(x.userId))) {
      await db
        .insert(surveySamples)
        .values({ userId: r.userId, day: dd, filled: 0, sent: r.sample })
        .onConflictDoUpdate({ target: [surveySamples.userId, surveySamples.day], set: { filled: 0, sent: r.sample } });
    }
    await audit(me, "update", "survey_samples", dd);
    revalidatePath("/performance");
    return { ok: true };
  });
}

/** SPV Patrel approves the closing report; only then does the case appear in Riwayat komplain. */
export async function verifyCaseAction(complaintId: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("perfTax", "E");
    const id = uuid.parse(complaintId);
    const allowed = (await branchesForUser(me)).map((b) => b.id);
    const [own] = allowed.length ? await db.select({ id: complaints.id }).from(complaints).where(and(eq(complaints.id, id), inArray(complaints.branchId, allowed))) : [];
    if (!own) return fail("common.forbidden");
    const now = new Date();
    await db.transaction(async (tx) => {
      // A second click (or a second checker) keeps the first verification.
      const [done] = await tx
        .update(completions)
        .set({ verifiedById: me.id, verifiedAt: now })
        .where(and(eq(completions.complaintId, id), isNull(completions.verifiedAt)))
        .returning({ classification: completions.classification });
      if (!done) return;
      const [c] = await tx.select({ code: complaints.code }).from(complaints).where(eq(complaints.id, id));
      await tx.insert(complaintPosts).values({ complaintId: id, authorId: me.id, kind: "system", body: `verified:${me.name}`, createdAt: now });
      await tx.insert(auditLog).values({ userId: me.id, action: "verify", entity: "complaint", entityId: c.code, detail: done });
    });
    revalidatePath("/performance");
    revalidatePath("/history");
    revalidatePath("/complaints/[code]", "page");
    return { ok: true };
  });
}

const sopInput = z.object({
  month: month,
  branchId: uuid,
  doctorName: z.string().trim().min(1).max(120),
  kind: z.number().int().min(0).max(SOP_KINDS.length - 1),
  amount: z.number().int().min(0).max(2_000_000_000),
});

export async function addSopAction(input: z.input<typeof sopInput>): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("insSop", "E");
    // Pricing SOP data is entered only by the Patrel team (from Insight).
    if (me.team !== "patrel") return fail("common.forbidden");
    const v = sopInput.parse(input);
    await db.insert(sopViolations).values({ ...v, createdById: me.id });
    revalidatePath("/performance");
    revalidatePath("/insights");
    return { ok: true };
  });
}

export async function deleteSopAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("insSop", "E");
    // Pricing SOP data is entered only by the Patrel team (from Insight).
    if (me.team !== "patrel") return fail("common.forbidden");
    await db.delete(sopViolations).where(eq(sopViolations.id, uuid.parse(id)));
    await audit(me, "delete", "sop_violation", id);
    revalidatePath("/performance");
    revalidatePath("/insights");
    return { ok: true };
  });
}

/** CSV columns: Bulan (YYYY-MM), Cabang, Dokter, Pelanggaran (1–4 or text), Selisih. Duplicate rows are skipped. */
export async function importSopAction(text: string): Promise<ActionResult<{ imported: number; skipped: number }>> {
  return guarded(async () => {
    const me = await actionUser("insSop", "E");
    // Pricing SOP data is entered only by the Patrel team (from Insight).
    if (me.team !== "patrel") return fail("common.forbidden");
    if (text.length > 1_000_000) return fail("survey.errFile");
    const rows = parseCsv(text);
    if (rows.length < 2) return fail("survey.errEmpty");
    const keys = rows[0].map(headerKey);
    const idx = (...names: string[]) => keys.findIndex((k) => names.map(headerKey).includes(k));
    const c = { month: idx("bulan", "month"), branch: idx("cabang", "branch"), doctor: idx("dokter", "doctor"), kind: idx("pelanggaran", "jenis", "violation"), amount: idx("selisih", "selisih rp", "amount") };
    if (c.month < 0 || c.branch < 0 || c.doctor < 0) return fail("perf.errCols");
    const all = await db.select({ id: branches.id, code: branches.code, name: branches.name }).from(branches);
    const byKey = new Map(all.flatMap((b) => [[b.name.toLowerCase(), b.id] as const, [b.code.toLowerCase(), b.id] as const]));
    const existing = await db.select().from(sopViolations);
    const seen = new Set(existing.map((e) => `${e.month}|${e.branchId}|${e.doctorName.toLowerCase()}|${e.kind}|${e.amount}`));
    let imported = 0, skipped = 0;
    for (const r of rows.slice(1, 2001)) {
      const m = (r[c.month] ?? "").trim().slice(0, 7);
      const branchId = byKey.get((r[c.branch] ?? "").trim().toLowerCase());
      const doctorName = (r[c.doctor] ?? "").trim().slice(0, 120);
      const kRaw = c.kind >= 0 ? (r[c.kind] ?? "").trim() : "";
      const kNum = Number(kRaw);
      const kind = kNum >= 1 && kNum <= SOP_KINDS.length ? kNum - 1 : /diskon|discount/i.test(kRaw) ? 1 : /paket|package/i.test(kRaw) ? 2 : /bawah|below|harga/i.test(kRaw) ? 0 : 3;
      const amount = c.amount >= 0 ? Math.max(0, Math.round(Number((r[c.amount] ?? "").replace(/[^\d]/g, "")) || 0)) : 0;
      const key = `${m}|${branchId}|${doctorName.toLowerCase()}|${kind}|${amount}`;
      if (!MONTH_RE.test(m) || !branchId || !doctorName || seen.has(key)) {
        skipped++;
        continue;
      }
      seen.add(key);
      await db.insert(sopViolations).values({ month: m, branchId, doctorName, kind, amount, createdById: me.id });
      imported++;
    }
    await audit(me, "import", "sop_violation", null, { imported, skipped });
    revalidatePath("/performance");
    revalidatePath("/insights");
    return { ok: true, imported, skipped };
  });
}

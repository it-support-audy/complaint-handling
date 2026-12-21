"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { parseCsv, headerKey } from "@/lib/csv";
import { specialistOf } from "@/lib/domain";
import { MONTH_RE } from "@/lib/period";
import { SOP_KINDS } from "@/lib/raport";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { branchesForUser } from "@/server/queries";
import { actionUser } from "@/server/session";
import { validTaxonomyChain } from "@/server/taxonomy-chain";

const { raportInputs, perfNotes, surveySamples, completions, sopViolations, notifications, branches, users, stageLog, taxonomyUnits, compensations } = schema;
const uuid = z.uuid();
const month = z.string().regex(MONTH_RE);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function setPositiveAction(branchId: string, m: string, value: number | null): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("raportTable", "E");
    const v = z.object({ branchId: uuid, m: month, value: z.number().int().min(0).max(100_000).nullable() }).parse({ branchId, m, value });
    if (!(await branchesForUser(me)).some((b) => b.id === v.branchId)) return fail("common.forbidden");
    if (v.value === null) await db.delete(raportInputs).where(and(eq(raportInputs.branchId, v.branchId), eq(raportInputs.month, v.m)));
    else
      await db
        .insert(raportInputs)
        .values({ branchId: v.branchId, month: v.m, positive: v.value, updatedById: me.id })
        .onConflictDoUpdate({ target: [raportInputs.branchId, raportInputs.month], set: { positive: v.value, updatedById: me.id } });
    revalidatePath("/raport");
    return { ok: true };
  });
}

/**
 * Import of positive respondents per branch for a month. CSV columns: Cabang (name or code),
 * Responden positif, and optionally Total responden (what the positive number is out of).
 */
export async function importPositiveAction(m: string, text: string): Promise<ActionResult<{ imported: number; skipped: number }>> {
  return guarded(async () => {
    const me = await actionUser("raportTable", "E");
    const mm = month.parse(m);
    if (text.length > 1_000_000) return fail("survey.errFile");
    const rows = parseCsv(text);
    if (rows.length < 2) return fail("survey.errEmpty");
    const keys = rows[0].map(headerKey);
    const idx = (...names: string[]) => keys.findIndex((k) => names.map(headerKey).includes(k));
    const c = {
      branch: idx("cabang", "branch", "klinik"),
      positive: idx("responden positif", "positif", "positive", "positive respondents"),
      total: idx("total responden", "total", "responden", "respondents"),
    };
    if (c.branch < 0 || c.positive < 0) return fail("raport.errCols");
    const allowed = await branchesForUser(me);
    const byKey = new Map(allowed.flatMap((b) => [[b.name.toLowerCase(), b.id] as const, [b.code.toLowerCase(), b.id] as const]));
    const num = (v: string | undefined) => {
      const d = (v ?? "").replace(/[^\d]/g, "");
      return d === "" ? null : Math.min(100_000, Number(d));
    };
    let imported = 0, skipped = 0;
    for (const r of rows.slice(1, 501)) {
      const branchId = byKey.get((r[c.branch] ?? "").trim().toLowerCase());
      const positive = num(r[c.positive]);
      const total = c.total >= 0 ? num(r[c.total]) : null;
      if (!branchId || positive === null || (total !== null && total < positive)) {
        skipped++;
        continue;
      }
      await db
        .insert(raportInputs)
        .values({ branchId, month: mm, positive, total, updatedById: me.id })
        .onConflictDoUpdate({ target: [raportInputs.branchId, raportInputs.month], set: { positive, total, updatedById: me.id } });
      imported++;
    }
    await audit(me, "import", "raport_positive", mm, { imported, skipped });
    revalidatePath("/raport");
    return { ok: true, imported, skipped };
  });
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

export async function verifyTaxonomyAction(complaintId: string): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("perfTax", "E");
    await db.update(completions).set({ verifiedById: me.id, verifiedAt: new Date() }).where(eq(completions.complaintId, uuid.parse(complaintId)));
    revalidatePath("/performance");
    return { ok: true };
  });
}

const optUuid = z.union([uuid, z.literal(""), z.null()]).transform((v) => v || null);
const verifyEditInput = z.object({
  unitId: uuid,
  /** Required for the dentist unit, ignored for the others. */
  doctorName: z.string().trim().max(120),
  transactionValue: z.number().int().min(0).max(2_000_000_000).nullable(),
  domainId: uuid,
  categoryId: uuid,
  treatmentId: optUuid,
  subTreatmentId: optUuid,
  /** Who responded to the patient (stage "Direspons"); null keeps it as is. */
  contactedById: optUuid,
});
export type VerifyEditInput = z.input<typeof verifyEditInput>;

/** Fix the unit, doctor, transaction value, taxonomy and "who responded" of a closed case while verifying it (Patrel's Performance). */
export async function editVerificationAction(complaintId: string, input: VerifyEditInput): Promise<ActionResult> {
  return guarded(async () => {
    const me = await actionUser("perfTax", "E");
    const id = uuid.parse(complaintId);
    const v = verifyEditInput.parse(input);
    const [done] = await db.select().from(completions).where(eq(completions.complaintId, id));
    if (!done) return fail("common.forbidden");
    if (!(await validTaxonomyChain(v))) return fail("case.errComplete");
    const [unit] = await db.select().from(taxonomyUnits).where(eq(taxonomyUnits.id, v.unitId));
    const isDoctor = /dokter gigi/i.test(unit?.name ?? "");
    if (!unit || (isDoctor && !v.doctorName)) return fail("case.errComplete");
    const doctorName = isDoctor ? v.doctorName : null;
    const specialist = specialistOf(doctorName ?? "") || null;
    // With compensation requests the transaction value follows them, as in the closing form.
    const comps = await db.select({ total: compensations.total }).from(compensations).where(and(eq(compensations.complaintId, id), ne(compensations.status, "rejected")));
    const compTotal = comps.reduce((a, x) => a + x.total, 0);
    const transactionValue = compTotal > 0 ? compTotal : v.transactionValue;
    let contact: { id: string } | undefined;
    if (v.contactedById) {
      [contact] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, v.contactedById), eq(users.active, true), ne(users.team, "management")));
      if (!contact) return fail("common.failed");
    }
    await db.transaction(async (tx) => {
      await tx
        .update(completions)
        .set({ unitId: v.unitId, doctorName, specialist, transactionValue, domainId: v.domainId, categoryId: v.categoryId, treatmentId: v.treatmentId, subTreatmentId: v.subTreatmentId })
        .where(eq(completions.complaintId, id));
      if (contact) await tx.update(stageLog).set({ contactedById: contact.id }).where(and(eq(stageLog.complaintId, id), eq(stageLog.stage, 1)));
    });
    await audit(me, "taxonomy.edit", "complaint", id, {
      from: { unitId: done.unitId, doctorName: done.doctorName, transactionValue: done.transactionValue, domainId: done.domainId, categoryId: done.categoryId, treatmentId: done.treatmentId, subTreatmentId: done.subTreatmentId },
      to: { ...v, doctorName, transactionValue },
    });
    revalidatePath("/performance");
    revalidatePath("/insights");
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

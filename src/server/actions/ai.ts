"use server";

import { revalidatePath } from "next/cache";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getI18n } from "@/i18n/server";
import { list } from "@/i18n/shared";
import { rupiah } from "@/lib/domain";
import { AiError, aiModel, maskPatient, summarize } from "@/server/ai-summary";
import { audit, fail, guarded, type ActionResult } from "@/server/guard";
import { actionUser, withVisibility } from "@/server/session";

const { complaints, complaintPosts, caseSummaries } = schema;

/** Ignore repeat clicks: a summary newer than this is returned as is. */
const MIN_GAP_MS = 60_000;

const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : "-");

export async function summarizeCaseAction(code: string): Promise<ActionResult> {
  return guarded(async () => {
    const user = await actionUser("case", "V");
    const { t, dict, locale } = await getI18n();
    const [base] = await db
      .select({ id: complaints.id })
      .from(complaints)
      .where(withVisibility(user, "case", eq(complaints.code, z.string().max(20).parse(code))));
    if (!base) return fail("common.forbidden");

    const c = await db.query.complaints.findFirst({
      where: eq(complaints.id, base.id),
      with: {
        patient: true,
        branch: { columns: { name: true } },
        posts: { with: { author: { columns: { name: true, team: true } } }, orderBy: asc(complaintPosts.createdAt) },
        completion: true,
        compensations: true,
      },
    });
    if (!c) return fail("common.forbidden");

    const [prev] = await db.select().from(caseSummaries).where(eq(caseSummaries.complaintId, c.id));
    if (prev && Date.now() - prev.generatedAt.getTime() < MIN_GAP_MS && prev.postCount === c.posts.length) return { ok: true };

    const stages = list(dict, "enums.stage");
    const post = (p: (typeof c.posts)[number]) => {
      const who = p.author ? `${p.author.name} (${t(`enums.contact.${p.author.team}`)})` : t("case.system");
      const tag = p.tag ? ` [${t(p.tag === "chronology" ? "case.tagChrono" : "case.tagSol")}]` : "";
      let body = p.body;
      if (p.kind === "system") {
        const [key, arg = ""] = [p.body.slice(0, p.body.indexOf(":")), p.body.slice(p.body.indexOf(":") + 1)];
        body = key === "progress" ? `Progress → ${stages[Number(arg.split("|")[0])] ?? arg}` : `${key}: ${arg.split("|").join(" ")}`;
      }
      return `- ${day(p.createdAt)} · ${who}${tag}: ${body}`;
    };
    const lines = [
      `Kode: ${c.code}`,
      `Ringkasan keluhan: ${c.summary}`,
      `Cabang: ${c.branch.name}`,
      `Sumber: ${t(`enums.source.${c.source}`)} · Kategori: ${t(`enums.category.${c.category}`)} · Tingkat: ${t(`enums.severity.${c.severity}`)} · Prioritas: ${t(`enums.priority.${c.priority}`)}`,
      `Status: ${c.status === "open" ? `terbuka, tahap ${stages[c.stage]}` : "ditutup"}`,
      `Dibuat: ${day(c.createdAt)} · Tanggal tindakan: ${c.treatmentDate ?? "-"}`,
      `Batas SLA solusi: ${day(c.solutionDueAt)} (terkirim: ${day(c.solutionSentAt)}) · Batas SLA selesai: ${day(c.resolveDueAt)} (ditutup: ${day(c.closedAt)})`,
      `Waktu sekarang: ${day(new Date())}`,
      "",
      "Kronologi awal:",
      c.chronologyText || "-",
      "",
      "Percakapan:",
      ...(c.posts.length ? c.posts.map(post) : ["-"]),
    ];
    if (c.compensations.length) {
      lines.push("", "Kompensasi:");
      for (const x of c.compensations) lines.push(`- ${t(`comp.type.${x.type}`)} ${rupiah(x.total)} · ${t(`comp.status.${x.status}`)} · ${x.reason}`);
    }
    if (c.completion) {
      const k = c.completion;
      lines.push("", "Penyelesaian:", `Klasifikasi: ${k.classification} · Respon pasien: ${k.patientResponse}`, `Solusi: ${k.solutionText}`, `Root cause: ${k.rootCauseCategory ?? "-"} — ${k.rootCause ?? "-"}`);
    }
    const text = maskPatient(lines.join("\n"), c.patient);

    let content;
    try {
      content = await summarize(text, locale === "en" ? "en" : "id");
    } catch (e) {
      if (e instanceof AiError) return fail(e.key);
      throw e;
    }
    const row = { content, model: aiModel(), postCount: c.posts.length, generatedById: user.id, generatedAt: new Date() };
    await db.insert(caseSummaries).values({ complaintId: c.id, ...row }).onConflictDoUpdate({ target: caseSummaries.complaintId, set: row });
    await audit(user, "summarize", "complaint", c.id, { model: row.model });
    revalidatePath(`/complaints/${c.code}`);
    return { ok: true };
  });
}

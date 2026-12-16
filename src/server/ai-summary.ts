import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { CaseSummary } from "@/db/schema";

/** The AI summary is on only when an API key is configured on the server. */
export const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);
export const aiModel = () => process.env.ANTHROPIC_MODEL || "claude-opus-5-5";

/** Models that accept server-side refusal fallbacks with `fallbacks: "default"`. */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);

/** Whole case text sent to the model; larger cases are refused rather than cut short. */
export const MAX_INPUT_CHARS = 150_000;

export type Patient = { name: string; phone: string | null; mrNumber: string | null };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replaces the patient's name, phone, MR number, and any phone number or email in free text
 * with placeholders, so no patient identifiers leave the server.
 */
export function maskPatient(text: string, p: Patient) {
  // Emails and phone numbers first, so a name inside an email address does not break it apart.
  let out = text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[EMAIL]");
  // Phone-like digit runs (8+ digits with optional +, spaces or dashes).
  out = out.replace(/\+?\d[\d\s-]{6,}\d/g, (m) => (m.replace(/\D/g, "").length >= 8 ? "[TELEPON]" : m));
  if (p.mrNumber?.trim()) out = out.replace(new RegExp(escapeRe(p.mrNumber.trim()), "gi"), "[NO_MR]");
  // A letter-free marker while replacing, so name parts cannot match inside an earlier replacement.
  const MARK = "\u0000";
  if (p.name.trim()) {
    out = out.replace(new RegExp(escapeRe(p.name.trim()), "gi"), MARK);
    // Parts of the name on their own ("Bu Sari"), skipping titles and short words.
    const parts = p.name
      .split(/[\s.,]+/)
      .filter((w) => w.length >= 3 && !/^(ibu|bapak|bpk|sdr|sdri|nn|ny|tn|mr|mrs|ms|kak|dr|drg)$/i.test(w));
    for (const w of parts) out = out.replace(new RegExp(`\\b${escapeRe(w)}\\b`, "gi"), MARK);
  }
  return out.replace(/\u0000+/g, "[PASIEN]");
}

const summarySchema = z.object({
  overview: z.string().describe("2–4 kalimat: inti keluhan dan dampaknya ke pasien."),
  timeline: z.array(z.string()).describe("Kejadian penting berurutan, tiap butir diawali tanggal (mis. '9 Des: ...')."),
  status: z.string().describe("Posisi kasus sekarang: tahap, siapa yang menangani, status SLA."),
  nextSteps: z.array(z.string()).describe("Langkah konkret berikutnya yang belum dilakukan."),
  risks: z.array(z.string()).describe("Risiko atau hal yang perlu perhatian (SLA, eskalasi, kompensasi). Kosong jika tidak ada."),
});

const SYSTEM = `You summarise patient complaint cases for the Patient Relation team of a dental clinic chain.
Use only facts in the case data. Do not invent names, dates, amounts or outcomes; if something is unknown, leave it out.
Patient identifiers are replaced with placeholders such as [PASIEN], [TELEPON], [NO_MR] and [EMAIL]; keep them as they are and never try to guess the real values.
Staff names may be used. Keep each point short and concrete, and write for a busy supervisor.`;

export class AiError extends Error {
  constructor(public key: string) {
    super(key);
  }
}

/** Sends the masked case text to Claude and returns the structured summary. */
export async function summarize(caseText: string, language: "id" | "en"): Promise<CaseSummary> {
  if (!aiEnabled()) throw new AiError("ai.errOff");
  if (caseText.length > MAX_INPUT_CHARS) throw new AiError("ai.errTooLong");
  const model = aiModel();
  const client = new Anthropic({ timeout: 90_000, maxRetries: 1 });
  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(summarySchema) },
      ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      messages: [
        {
          role: "user",
          content: `Write the summary in ${language === "id" ? "Bahasa Indonesia" : "English"}.\n\n<case>\n${caseText}\n</case>`,
        },
      ],
    });
    if (response.stop_reason === "refusal") throw new AiError("ai.errRefused");
    if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new AiError("ai.errApi");
    return response.parsed_output;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError("ai.errKey");
    if (e instanceof Anthropic.RateLimitError) throw new AiError("ai.errBusy");
    if (e instanceof Anthropic.APIError) {
      console.error("Claude API error", e.status, e.message);
      throw new AiError("ai.errApi");
    }
    throw e;
  }
}

const rootCauseSchema = z.object({
  analysis: z.string().describe("3–6 kalimat: akar masalah kasus ini, bukti dari data, dan pencegahan agar tidak terulang."),
});

const ROOT_SYSTEM = `You write the root cause analysis of a closed patient complaint for the Patient Relation team of a dental clinic chain.
Use only facts in the case data; do not invent names, dates, amounts or outcomes. Patient identifiers are replaced with placeholders such as [PASIEN]; keep them as they are.
Name the most likely root cause in the given root cause category, the evidence for it, and one or two concrete prevention steps. Plain prose, no headings or bullet points.`;

/** Drafts the root cause analysis from the masked case text; staff can edit it before saving. */
export async function draftRootCause(caseText: string, language: "id" | "en"): Promise<string> {
  if (!aiEnabled()) throw new AiError("ai.errOff");
  if (caseText.length > MAX_INPUT_CHARS) throw new AiError("ai.errTooLong");
  const model = aiModel();
  const client = new Anthropic({ timeout: 90_000, maxRetries: 1 });
  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 4000,
      system: ROOT_SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(rootCauseSchema) },
      ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      messages: [{ role: "user", content: `Write in ${language === "id" ? "Bahasa Indonesia" : "English"}.\n\n<case>\n${caseText}\n</case>` }],
    });
    if (response.stop_reason === "refusal") throw new AiError("ai.errRefused");
    if (response.stop_reason === "max_tokens" || !response.parsed_output) throw new AiError("ai.errApi");
    return response.parsed_output.analysis;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError("ai.errKey");
    if (e instanceof Anthropic.RateLimitError) throw new AiError("ai.errBusy");
    if (e instanceof Anthropic.APIError) {
      console.error("Claude API error", e.status, e.message);
      throw new AiError("ai.errApi");
    }
    throw e;
  }
}

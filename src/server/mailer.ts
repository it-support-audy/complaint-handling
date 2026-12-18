import nodemailer, { type Transporter } from "nodemailer";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";

const { users, complaints, branches } = schema;

/**
 * E-mail notifications over SMTP (made for Amazon SES, works with any SMTP server). Optional:
 * without SMTP_HOST nothing is sent and nothing fails.
 * Env: SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASS, SMTP_FROM, APP_URL (link in the e-mail).
 * Amazon SES: SMTP_HOST = email-smtp.<region>.amazonaws.com, SMTP_USER / SMTP_PASS = the SES SMTP
 * credentials (not IAM access keys), SMTP_FROM = an address on a verified SES identity.
 */
export function mailEnabled() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
}

let transport: Transporter | null = null;
function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    // 465 / 2465 (SES) are TLS from the start; 587 / 2587 must upgrade with STARTTLS, never plain text.
    const implicitTls = port === 465 || port === 2465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: implicitTls,
      requireTLS: !implicitTls,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transport;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** Header-safe single line (no CR/LF). */
const line = (s: string) => s.replace(/[\r\n]+/g, " ").slice(0, 200);

/**
 * Tells people they were put in a case: a new case they are a member of ("new"), or a case they
 * were called into later ("added"). Best effort: errors are logged, never thrown.
 */
export async function mailCaseMembers(complaintId: string, userIds: string[], actorName: string, kind: "new" | "added") {
  if (!mailEnabled() || !userIds.length) return;
  try {
    const [c] = await db
      .select({ code: complaints.code, summary: complaints.summary, severity: complaints.severity, branch: branches.name })
      .from(complaints)
      .innerJoin(branches, eq(branches.id, complaints.branchId))
      .where(eq(complaints.id, complaintId));
    if (!c) return;
    const to = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(and(inArray(users.id, userIds), eq(users.active, true)));
    if (!to.length) return;
    const base = (process.env.APP_URL ?? "").replace(/\/+$/, "");
    const link = base ? `${base}/complaints/${c.code}` : "";
    const lead = kind === "new" ? `${actorName} mencatat komplain baru dan Anda ada di kasusnya.` : `${actorName} menambahkan Anda ke kasus ini.`;
    const subject = line(`[Complaint Hub] ${c.code} · ${c.summary}`);
    const text = [lead, "", `${c.code} · ${c.branch} · ${c.severity}`, c.summary, "", link ? `Buka kasus: ${link}` : ""].join("\n");
    const html = `<p>${esc(lead)}</p><p><strong>${esc(c.code ?? "")}</strong> · ${esc(c.branch)} · ${esc(c.severity)}<br>${esc(c.summary)}</p>${
      link ? `<p><a href="${esc(link)}">Buka kasus</a></p>` : ""
    }`;
    const t = getTransport();
    // One e-mail per person so addresses are not shared with each other. Sent one after another to
    // stay under the SES sending rate; a failed address (e.g. not verified while SES is in the
    // sandbox) is logged and does not stop the others.
    for (const u of to) {
      try {
        await t.sendMail({ from: process.env.SMTP_FROM, to: { name: line(u.name), address: u.email }, subject, text, html });
      } catch (err) {
        console.error(`[mail] ${c.code} to ${u.email} failed`, err instanceof Error ? err.message : err);
      }
    }
  } catch (err) {
    console.error("[mail] case notification failed", err instanceof Error ? err.message : err);
  }
}

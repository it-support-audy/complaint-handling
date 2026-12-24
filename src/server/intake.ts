import { INTAKE_NAME } from "./patient-cases";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Category } from "@/lib/domain";
import { createComplaintRecord } from "@/server/complaint-service";

/**
 * Ticket intake from other systems: POST /api/tickets/intake.
 * Contract: Audy AI Medical docs/API-COMPLAINT-HUB.md. Audy sends an anonymised summary only
 * (no patient name, MR number or contact); staff use `reference` to ask the branch for details.
 */

const { intakeRequests, branches, users, roles, auditLog } = schema;

export const AUDY_SYSTEM = "audy-ai-medical";
export const AUDY_LABEL = "Audy AI Medical";
const SYSTEM_USER_EMAIL = "audy-ai-medical@integrasi.invalid";
const SYSTEM_ROLE_KEY = "integration";
const MAX_BODY_BYTES = 16_384;

/** Audy's categories, and whether each is a clinical or an operational complaint here. */
export const AUDY_CATEGORIES = {
  "Waktu tunggu": "ops",
  "Biaya & pembayaran": "ops",
  "Pelayanan staf": "ops",
  "Pelayanan dokter": "clinical",
  "Hasil perawatan": "clinical",
  "Fasilitas & kebersihan": "ops",
  Lainnya: "ops",
} as const satisfies Record<string, Category>;
type AudyCategory = keyof typeof AUDY_CATEGORIES;

export const intakeSchema = z.object({
  reference: z.uuid(),
  category: z.enum(Object.keys(AUDY_CATEGORIES) as [AudyCategory, ...AudyCategory[]]),
  summary: z.string().trim().min(1).max(2000),
  quote: z.string().trim().max(500).nullable().optional(),
  clinic_code: z.string().trim().min(1).max(40),
  occurred_at: z.iso.datetime({ offset: true }),
  source: z.literal(AUDY_SYSTEM),
});
export type IntakeBody = z.infer<typeof intakeSchema>;

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,200}$/;

function json(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
const error = (status: number, message: string) => json(status, { error: message });

/** API keys from AUDY_INTAKE_API_KEY; comma-separated so a key can be rotated without downtime. */
function configuredKeys(): string[] {
  return (process.env.AUDY_INTAKE_API_KEY ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

/** Constant-time: both sides are hashed first, so neither length nor content leaks through timing. */
function keyMatches(given: string, keys: string[]): boolean {
  const g = createHash("sha256").update(given).digest();
  let ok = false;
  for (const k of keys) ok = timingSafeEqual(g, createHash("sha256").update(k).digest()) || ok;
  return ok;
}

function bearer(request: Request): string | null {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  return m ? m[1].trim() : null;
}

function isUniqueViolation(e: unknown): boolean {
  for (let cur: unknown = e, i = 0; cur && i < 4; i++) {
    if ((cur as { code?: string }).code === "23505") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function existingTicket(key: string) {
  const [row] = await db.select({ ticketNo: intakeRequests.ticketNo }).from(intakeRequests).where(eq(intakeRequests.idempotencyKey, key));
  return row?.ticketNo ?? null;
}

/**
 * The (inactive, unable to sign in) user that intake cases are created by, so they show
 * "created by Audy AI Medical". Made on first use, with a role that has no permissions.
 */
async function systemUserId(): Promise<string> {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, SYSTEM_USER_EMAIL));
  if (u) return u.id;
  let [role] = await db.select({ id: roles.id }).from(roles).where(eq(roles.key, SYSTEM_ROLE_KEY));
  if (!role) {
    [role] = await db
      .insert(roles)
      .values({ key: SYSTEM_ROLE_KEY, name: "Integrasi sistem", scope: "own", permissions: {} })
      .onConflictDoUpdate({ target: roles.key, set: { key: SYSTEM_ROLE_KEY } })
      .returning({ id: roles.id });
  }
  // A random password nobody knows; the account is also inactive, so login is refused.
  const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 10);
  const [created] = await db
    .insert(users)
    .values({ name: AUDY_LABEL, email: SYSTEM_USER_EMAIL, passwordHash, roleId: role.id, team: "management", active: false })
    .onConflictDoUpdate({ target: users.email, set: { email: SYSTEM_USER_EMAIL } })
    .returning({ id: users.id });
  return created.id;
}

/** Branch whose code matches clinic_code (case-insensitive); else AUDY_INTAKE_FALLBACK_BRANCH. */
async function findBranch(clinicCode: string): Promise<{ id: string; matched: boolean } | null> {
  const byCode = async (code: string) => {
    const [b] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(sql`lower(${branches.code}) = lower(${code})`)
      .orderBy(sql`${branches.active} desc`)
      .limit(1);
    return b ?? null;
  };
  const exact = await byCode(clinicCode);
  if (exact) return { id: exact.id, matched: true };
  const fallback = process.env.AUDY_INTAKE_FALLBACK_BRANCH?.trim();
  const fb = fallback ? await byCode(fallback) : null;
  return fb ? { id: fb.id, matched: false } : null;
}

const jakartaDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
const jakartaDateTime = (d: Date) =>
  `${new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(d)} WIB`;

function title(summary: string) {
  const line = summary.split("\n")[0].trim();
  return line.length > 140 ? `${line.slice(0, 137).trimEnd()}…` : line.length >= 3 ? line : `${AUDY_LABEL}: ${line}`;
}

function chronology(v: IntakeBody, occurredAt: Date, branchMatched: boolean) {
  return [
    `Dikirim otomatis oleh ${AUDY_LABEL} dari rekaman konsultasi (sudah dianonimkan: tanpa nama, No. RM, dan kontak pasien).`,
    `Kategori Audy: ${v.category}`,
    `Waktu kunjungan: ${jakartaDateTime(occurredAt)}`,
    `Ringkasan:\n${v.summary}`,
    v.quote ? `Kutipan pasien: "${v.quote}"` : "",
    branchMatched ? "" : `Kode cabang Audy "${v.clinic_code}" tidak ditemukan di Master data → Cabang; kasus dimasukkan ke cabang cadangan. Pindahkan ke cabang yang benar.`,
    `Referensi kunjungan Audy: ${v.reference}`,
    `Untuk identitas dan detail pasien, tanyakan ke admin medis cabang dengan menyebut referensi di atas.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type IntakeHooks = {
  /** Called after a new case was created (not on a replay), e.g. to e-mail its members. */
  onCreated?: (created: { id: string; code: string; notified: string[] }) => void;
};

export async function handleIntake(request: Request, hooks: IntakeHooks = {}): Promise<Response> {
  const keys = configuredKeys();
  if (!keys.length) return error(503, "Intake API belum diaktifkan (AUDY_INTAKE_API_KEY kosong)");
  const token = bearer(request);
  if (!token || !keyMatches(token, keys)) return error(401, "Kunci API tidak valid");

  const idemKey = request.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_KEY.test(idemKey)) return error(400, "Header Idempotency-Key wajib diisi (maks. 200 karakter: huruf, angka, . _ : -)");

  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return error(400, "Body terlalu besar (maks. 16 KB)");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return error(400, "Body harus berupa JSON");
  }

  // A retry of a ticket that was already made gets the same number, even if the body differs.
  const known = await existingTicket(idemKey);
  if (known) return json(200, { ticket_no: known });

  const parsed = intakeSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return error(422, `Field tidak valid: ${issue.path.join(".") || "body"} (${issue.message})`);
  }
  const v = parsed.data;
  const occurredAt = new Date(v.occurred_at);

  const branch = await findBranch(v.clinic_code);
  if (!branch) return error(422, `clinic_code "${v.clinic_code}" tidak dikenal di Complaint Hub`);

  const createdById = await systemUserId();
  try {
    const created = await createComplaintRecord(
      {
        source: "audy",
        category: AUDY_CATEGORIES[v.category],
        severity: "mild",
        priority: "medium",
        summary: title(v.summary),
        chronology: null,
        chronologyText: chronology(v, occurredAt, branch.matched),
        branchId: branch.id,
        treatmentDate: jakartaDate(occurredAt),
        patient: { name: INTAKE_NAME, phone: null, mrNumber: null, unidentified: true },
        extraMemberIds: [],
        createdById,
      },
      async (tx, { id, code }) => {
        // Same transaction as the case: a concurrent request with this key fails here and is rolled back.
        await tx.insert(intakeRequests).values({ idempotencyKey: idemKey, system: v.source, reference: v.reference, complaintId: id, ticketNo: code });
        await tx.insert(auditLog).values({
          userId: createdById,
          action: "intake",
          entity: "complaint",
          entityId: id,
          detail: { code, system: v.source, reference: v.reference, clinicCode: v.clinic_code, branchMatched: branch.matched },
        });
      },
    );
    hooks.onCreated?.(created);
    return json(201, { ticket_no: created.code });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const again = await existingTicket(idemKey);
      if (again) return json(200, { ticket_no: again });
    }
    throw e;
  }
}

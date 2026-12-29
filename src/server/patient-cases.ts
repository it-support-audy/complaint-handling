import { and, asc, desc, eq, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { NAME_TITLES, mrKey, nameKey, phoneKey, type PatientQuery } from "@/lib/patient-match";

const { complaints, patients, branches } = schema;

/** Names the app fills in for a patient nobody identified: the same text, not the same person. */
export const UNIDENTIFIED_NAME = "Pasien belum teridentifikasi";
export const INTAKE_NAME = "Pasien (via Audy AI Medical)";
const PLACEHOLDERS = [UNIDENTIFIED_NAME, INTAKE_NAME].map(nameKey);
const LIMIT = 50;

/** Why a case is shown: the chosen patient, or another record with the same MR number, phone or (weakest) name. */
export type MatchReason = "patient" | "mr" | "phone" | "name";

// The same rules as phoneKey, mrKey and nameKey, for the stored values.
export const phoneSql = sql`regexp_replace(regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g'), '^0*(62)?0*', '')`;
export const mrSql = sql`regexp_replace(upper(coalesce(${patients.mrNumber}, '')), '[^A-Z0-9]', '', 'g')`;
const nameSql = sql`regexp_replace(btrim(regexp_replace(lower(${patients.name}), '[^a-z0-9]+', ' ', 'g')), ${`^(${NAME_TITLES}) `}, '')`;

/**
 * Every case, open or closed, of the patient on the form. The same person is often registered more than once,
 * so other records with the same MR number, phone or name count too. Open cases first, then the newest.
 */
export async function findPatientCases(q: PatientQuery) {
  const [chosen] = q.id ? await db.select().from(patients).where(eq(patients.id, q.id)) : [];
  if (q.id && !chosen) return [];
  const mr = mrKey(q.mrNumber) || mrKey(chosen?.mrNumber);
  const phone = phoneKey(chosen ? chosen.phone : q.phone);
  const typed = nameKey(chosen ? chosen.name : q.name);
  const name = PLACEHOLDERS.includes(typed) ? "" : typed;
  const same = [
    chosen ? eq(patients.id, chosen.id) : undefined,
    mr ? sql`${mrSql} = ${mr}` : undefined,
    phone ? sql`${phoneSql} = ${phone}` : undefined,
    // Two different MR numbers are two people, however equal the names.
    name ? and(sql`${nameSql} = ${name}`, mr ? sql`${mrSql} = ''` : undefined) : undefined,
  ].filter(Boolean);
  if (!same.length) return [];

  const rows = await db
    .select({
      id: complaints.id,
      code: complaints.code,
      status: complaints.status,
      branchId: complaints.branchId,
      branchName: branches.name,
      createdAt: complaints.createdAt,
      closedAt: complaints.closedAt,
      patientId: patients.id,
      patientName: patients.name,
      phone: patients.phone,
      mrNumber: patients.mrNumber,
    })
    .from(complaints)
    .innerJoin(patients, eq(patients.id, complaints.patientId))
    .innerJoin(branches, eq(branches.id, complaints.branchId))
    .where(or(...same))
    .orderBy(asc(complaints.status), desc(complaints.createdAt))
    .limit(LIMIT);
  return rows.map(({ phone: p, mrNumber, ...r }) => ({
    ...r,
    reason: (r.patientId === chosen?.id ? "patient" : mr && mrKey(mrNumber) === mr ? "mr" : phone && phoneKey(p) === phone ? "phone" : "name") as MatchReason,
  }));
}

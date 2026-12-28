import { ilike, inArray, or, and, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { maskPhone, phoneKey } from "@/lib/patient-match";
import { phoneSql } from "./patient-cases";

const { patients, complaints } = schema;

/** `other`: the patient has no case in the user's branches; their phone number is masked. */
export type FoundPatient = { id: string; name: string; phone: string | null; mrNumber: string | null; other: boolean };

/**
 * Registered patients by name, MR number or phone, for "Log a complaint". Patients of every branch are found,
 * or the same person would be registered twice. `branchIds` are the user's branches, null for all of them.
 */
export async function searchPatients(q: string, branchIds: string[] | null): Promise<FoundPatient[]> {
  const needle = q.trim().slice(0, 60);
  if (needle.length < 2) return [];
  const like = `%${needle.replace(/[%_\\]/g, "\\$&")}%`;
  const own =
    branchIds === null
      ? sql<boolean>`true`
      : branchIds.length
        ? sql<boolean>`${inArray(patients.id, db.select({ id: complaints.patientId }).from(complaints).where(inArray(complaints.branchId, branchIds)))}`
        : sql<boolean>`false`;
  const phone = phoneKey(needle);
  const rows = await db
    .select({ id: patients.id, name: patients.name, phone: patients.phone, mrNumber: patients.mrNumber, own })
    .from(patients)
    // A masked number is only found by the whole number: part of one would let it be guessed digit by digit.
    .where(or(ilike(patients.name, like), ilike(patients.mrNumber, like), and(own, ilike(patients.phone, like)), phone ? sql`${phoneSql} = ${phone}` : undefined))
    .orderBy(patients.name)
    .limit(8);
  return rows.map(({ own: mine, ...p }) => ({ ...p, phone: mine ? p.phone : maskPhone(p.phone), other: !mine }));
}

import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";

const { taxonomyNodes } = schema;

export type TaxonomyPick = { domainId: string; categoryId: string; treatmentId?: string | null; subTreatmentId?: string | null };

/**
 * The taxonomy picks must form one chain: domain › category › treatment › sub-treatment. Treatment
 * (and sub-treatment) are required as soon as the level above has active children, and must be
 * empty otherwise.
 */
export async function validTaxonomyChain(v: TaxonomyPick): Promise<boolean> {
  const ids = [v.domainId, v.categoryId, v.treatmentId, v.subTreatmentId].filter((x): x is string => Boolean(x));
  const nodes = await db.select().from(taxonomyNodes).where(inArray(taxonomyNodes.id, ids));
  const node = (id: string | null | undefined) => nodes.find((n) => n.id === id);
  const domain = node(v.domainId);
  const category = node(v.categoryId);
  const treatment = node(v.treatmentId);
  const sub = node(v.subTreatmentId);
  if (!domain || domain.level !== 1 || !category || category.parentId !== domain.id) return false;
  const hasKids = async (parentId: string) =>
    (await db.select({ id: taxonomyNodes.id }).from(taxonomyNodes).where(and(eq(taxonomyNodes.parentId, parentId), eq(taxonomyNodes.active, true))).limit(1)).length > 0;
  if ((await hasKids(category.id)) ? !treatment || treatment.parentId !== category.id : Boolean(v.treatmentId)) return false;
  if (treatment && (await hasKids(treatment.id)) ? !sub || sub.parentId !== treatment.id : Boolean(v.subTreatmentId)) return false;
  return true;
}

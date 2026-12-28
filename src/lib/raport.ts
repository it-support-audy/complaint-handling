/** Patient satisfaction: satisfied = respondents − complaints; share = satisfied ÷ respondents, 0 without respondents. */
export function satisfaction(respondents: number, complaints: number) {
  const satisfied = Math.max(0, respondents - complaints);
  return { satisfied, share: respondents > 0 ? satisfied / respondents : 0 };
}

/** Fixed target of the survey link: the branch's average survey score of the month. */
export const LINK_TARGET = 4.8;

/**
 * Raport Clinic: PSI from survey link (35%), patient satisfaction (45%) and complaint handling (20%).
 * link = the branch's average survey score of the month (target 4.80);
 * patient satisfaction = (patients who responded − the branch's complaints) ÷ patients who responded;
 * handling = average handling score, 100 when the branch had no complaint.
 */
export function psiOf(i: { link: number | null; patients: number; complaints: number; handling: number }) {
  const la = i.link === null ? 0 : Math.min(1, i.link / LINK_TARGET);
  const { satisfied: positive, share: pa } = satisfaction(i.patients, i.complaints);
  const ha = Math.max(0, Math.min(100, i.handling)) / 100;
  const linkS = la * 35, posS = pa * 45, handS = ha * 20;
  return { positive, la, pa, linkS, posS, handS, psi: linkS + posS + handS };
}

/** PSI to points: 40 above 95.99 · 30 above 93 · 20 from 90 · else 0. */
export const psiPoints = (psi: number) => (psi > 95.99 ? 40 : psi > 93 ? 30 : psi >= 90 ? 20 : 0);

export const SOP_KINDS = ["below", "discount", "package", "other"] as const;

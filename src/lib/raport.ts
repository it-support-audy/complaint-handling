/** Fixed target of the survey link: the branch's average survey score of the month. */
export const LINK_TARGET = 4.8;

/**
 * Raport Clinic: PSI from survey link (35%), positive respondents (45%) and complaint handling (20%).
 * link = the branch's average survey score of the month (target 4.80); positive ÷ respondents;
 * handling = average handling score, 100 when the branch had no complaint.
 */
export function psiOf(i: { link: number | null; positive: number; respondents: number; handling: number }) {
  const la = i.link === null ? 0 : Math.min(1, i.link / LINK_TARGET);
  const pa = i.respondents > 0 ? Math.min(1, i.positive / i.respondents) : 0;
  const ha = Math.max(0, Math.min(100, i.handling)) / 100;
  const linkS = la * 35, posS = pa * 45, handS = ha * 20;
  return { la, pa, linkS, posS, handS, psi: linkS + posS + handS };
}

/** PSI to points: 40 above 95.99 · 30 above 93 · 20 from 90 · else 0. */
export const psiPoints = (psi: number) => (psi > 95.99 ? 40 : psi > 93 ? 30 : psi >= 90 ? 20 : 0);

export const SOP_KINDS = ["below", "discount", "package", "other"] as const;

import { z } from "zod";
import { CATEGORIES, SEVERITIES, SOURCES } from "./domain";

/** What a dashboard card shows: complaints matching one filter. */
export const CARD_KINDS = ["source", "category", "severity", "keyword"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export type DashCard = {
  id: string;
  /** Custom name; null shows the default name (default cards) or the filter. */
  title: string | null;
  kind: CardKind;
  /** Sources / categories / severities, or one keyword matched against the complaint summary. */
  values: string[];
};

export const KIND_VALUES: Record<Exclude<CardKind, "keyword">, readonly string[]> = {
  source: SOURCES,
  category: CATEGORIES,
  severity: SEVERITIES,
};

/** Default layout, after the prototype's cards (mapped to this app's sources). */
export const DEFAULT_CARDS: DashCard[] = [
  { id: "ots", title: null, kind: "source", values: ["ots"] },
  { id: "pr", title: null, kind: "source", values: ["pr"] },
  { id: "social", title: null, kind: "source", values: ["gr", "sosmed"] },
  { id: "implant", title: null, kind: "keyword", values: ["implant"] },
  { id: "email", title: null, kind: "source", values: ["email"] },
  { id: "esc", title: null, kind: "severity", values: ["special"] },
];

export const cardSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().trim().max(80).nullable(),
  kind: z.enum(CARD_KINDS),
  values: z.array(z.string().trim().min(1).max(60)).max(10),
});
export const layoutSchema = z.array(cardSchema).max(12);

/** Keeps only valid values for the card kind. */
export function cleanCard(c: DashCard): DashCard {
  const kind = c.kind;
  const values = kind === "keyword" ? c.values.slice(0, 1).map((v) => v.toLowerCase()) : c.values.filter((v) => KIND_VALUES[kind].includes(v));
  return { ...c, values: [...new Set(values)] };
}

export function parseLayout(raw: unknown): DashCard[] {
  const parsed = layoutSchema.safeParse(raw);
  return parsed.success ? parsed.data.map(cleanCard) : DEFAULT_CARDS;
}

export type CardRow = { source: string; category: string; severity: string; summary: string };

export function cardMatches(c: DashCard, r: CardRow) {
  if (!c.values.length) return false;
  if (c.kind === "keyword") return r.summary.toLowerCase().includes(c.values[0]);
  return c.values.includes(r[c.kind]);
}

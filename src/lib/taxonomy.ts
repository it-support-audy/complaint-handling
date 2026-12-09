export type TaxNode = { id: string; parentId: string | null; level: number; label: string; position: number; active: boolean };
export type NumberedNode = TaxNode & { number: string; childCount: number };

/** Adds "1", "1.2", "1.2.3"… to each node from its position among siblings. */
export function numberTaxonomy(nodes: TaxNode[]): NumberedNode[] {
  const byParent = new Map<string | null, TaxNode[]>();
  for (const n of nodes) byParent.set(n.parentId, [...(byParent.get(n.parentId) ?? []), n]);
  const out: NumberedNode[] = [];
  const walk = (parentId: string | null, prefix: string) => {
    const kids = (byParent.get(parentId) ?? []).sort((a, b) => a.position - b.position);
    kids.forEach((n, i) => {
      const number = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
      out.push({ ...n, number, childCount: byParent.get(n.id)?.length ?? 0 });
      walk(n.id, number);
    });
  };
  walk(null, "");
  return out;
}

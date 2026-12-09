/** Minimal shape of a TipTap / ProseMirror JSON document. */
export type RichNode = {
  type: string;
  text?: string;
  marks?: { type: string }[];
  attrs?: { level?: number };
  content?: RichNode[];
};

const NODES = new Set(["doc", "paragraph", "heading", "blockquote", "bulletList", "orderedList", "listItem", "text", "hardBreak"]);
const MARKS = new Set(["bold", "italic", "strike"]);
const MAX_NODES = 2000;

/**
 * Keeps only the node and mark types the editor offers and drops every other
 * attribute, so stored documents can never carry links, scripts or styles.
 */
export function sanitizeDoc(input: unknown): RichNode | null {
  let count = 0;
  const walk = (n: unknown, depth: number): RichNode | null => {
    if (!n || typeof n !== "object" || depth > 12 || ++count > MAX_NODES) return null;
    const node = n as Record<string, unknown>;
    if (typeof node.type !== "string" || !NODES.has(node.type)) return null;
    const out: RichNode = { type: node.type };
    if (node.type === "text") {
      if (typeof node.text !== "string" || !node.text) return null;
      out.text = node.text.slice(0, 20_000);
      if (Array.isArray(node.marks)) {
        const marks = node.marks
          .map((m) => (m && typeof m === "object" ? (m as { type?: unknown }).type : null))
          .filter((t): t is string => typeof t === "string" && MARKS.has(t))
          .map((type) => ({ type }));
        if (marks.length) out.marks = marks;
      }
      return out;
    }
    if (node.type === "heading") out.attrs = { level: 3 };
    if (Array.isArray(node.content)) {
      const kids = node.content.map((c) => walk(c, depth + 1)).filter((c): c is RichNode => c !== null);
      if (kids.length) out.content = kids;
    }
    return out;
  };
  const doc = walk(input, 0);
  return doc && doc.type === "doc" ? doc : null;
}

const BLOCKS = new Set(["paragraph", "heading", "blockquote", "listItem"]);

/** Plain-text copy of a document, one block per line. */
export function docToText(doc: RichNode | null): string {
  if (!doc) return "";
  const lines: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) lines.push(cur.trim());
    cur = "";
  };
  const walk = (n: RichNode) => {
    if (n.type === "text") cur += n.text ?? "";
    else if (n.type === "hardBreak") flush();
    else {
      for (const c of n.content ?? []) walk(c);
      if (BLOCKS.has(n.type)) flush();
    }
  };
  walk(doc);
  flush();
  return lines.join("\n");
}

export const CHRONOLOGY_TEMPLATE = ["Kronologi", "Subjective", "Objective", "Assessment", "Penyelesaian awal"];

export function templateDoc(): RichNode {
  return {
    type: "doc",
    content: CHRONOLOGY_TEMPLATE.flatMap((title) => [
      { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: title }] },
      { type: "paragraph" },
    ]),
  };
}

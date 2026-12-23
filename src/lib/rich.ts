/** Minimal shape of a TipTap / ProseMirror JSON document. */
export type RichMark = { type: string; attrs?: { href?: string; color?: string; fontSize?: string } };
export type RichNode = {
  type: string;
  text?: string;
  marks?: RichMark[];
  attrs?: { level?: number; textAlign?: string; src?: string; alt?: string; colspan?: number; rowspan?: number };
  content?: RichNode[];
};

const NODES = new Set([
  "doc",
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "text",
  "hardBreak",
  "codeBlock",
  "horizontalRule",
  "image",
  "table",
  "tableRow",
  "tableCell",
  "tableHeader",
]);
const SIMPLE_MARKS = new Set(["bold", "italic", "strike", "underline", "code"]);
const ALIGNS = new Set(["left", "center", "right", "justify"]);
const MAX_NODES = 4000;

/** Text sizes the editor offers; anything else is dropped. */
export const FONT_SIZES = ["12px", "14px", "18px", "24px"] as const;
/** Text colours the editor offers. */
export const TEXT_COLORS = ["#1F2A30", "#0B7F70", "#1D5FA8", "#6B3FA0", "#B3261E", "#C26A00", "#8A6D00", "#6B7780"] as const;

/** Inline images are uploaded files, served by the app itself. */
const IMG_SRC = /^\/api\/attachments\/[0-9a-f-]{36}$/i;
const HREF = /^(https?:\/\/|mailto:)[^\s"'<>]{1,1000}$/i;

function cleanMark(m: unknown): RichMark | null {
  if (!m || typeof m !== "object") return null;
  const mark = m as { type?: unknown; attrs?: Record<string, unknown> };
  if (typeof mark.type !== "string") return null;
  if (SIMPLE_MARKS.has(mark.type)) return { type: mark.type };
  if (mark.type === "link") {
    const href = typeof mark.attrs?.href === "string" ? mark.attrs.href.trim() : "";
    return HREF.test(href) ? { type: "link", attrs: { href } } : null;
  }
  if (mark.type === "textStyle") {
    const attrs: RichMark["attrs"] = {};
    const color = typeof mark.attrs?.color === "string" ? mark.attrs.color : "";
    const size = typeof mark.attrs?.fontSize === "string" ? mark.attrs.fontSize : "";
    if ((TEXT_COLORS as readonly string[]).includes(color)) attrs.color = color;
    if ((FONT_SIZES as readonly string[]).includes(size)) attrs.fontSize = size;
    return Object.keys(attrs).length ? { type: "textStyle", attrs } : null;
  }
  return null;
}

/**
 * Keeps only the node and mark types the editor offers and only known-safe attribute values,
 * so stored documents can never carry scripts, foreign images or styles beyond a fixed palette.
 */
export function sanitizeDoc(input: unknown): RichNode | null {
  let count = 0;
  const walk = (n: unknown, depth: number): RichNode | null => {
    if (!n || typeof n !== "object" || depth > 14 || ++count > MAX_NODES) return null;
    const node = n as Record<string, unknown>;
    if (typeof node.type !== "string" || !NODES.has(node.type)) return null;
    const out: RichNode = { type: node.type };
    const attrs = (node.attrs && typeof node.attrs === "object" ? node.attrs : {}) as Record<string, unknown>;
    if (node.type === "text") {
      if (typeof node.text !== "string" || !node.text) return null;
      out.text = node.text.slice(0, 20_000);
      if (Array.isArray(node.marks)) {
        const marks = node.marks.map(cleanMark).filter((m): m is RichMark => m !== null);
        if (marks.length) out.marks = marks;
      }
      return out;
    }
    if (node.type === "image") {
      const src = typeof attrs.src === "string" ? attrs.src : "";
      if (!IMG_SRC.test(src)) return null;
      out.attrs = { src };
      if (typeof attrs.alt === "string" && attrs.alt) out.attrs.alt = attrs.alt.slice(0, 200);
      return out;
    }
    if (node.type === "heading") out.attrs = { level: attrs.level === 2 ? 2 : 3 };
    if ((node.type === "paragraph" || node.type === "heading") && typeof attrs.textAlign === "string" && ALIGNS.has(attrs.textAlign) && attrs.textAlign !== "left") {
      out.attrs = { ...out.attrs, textAlign: attrs.textAlign };
    }
    if (node.type === "tableCell" || node.type === "tableHeader") {
      const span = (v: unknown) => (typeof v === "number" && v > 1 && v <= 20 ? Math.floor(v) : undefined);
      const colspan = span(attrs.colspan);
      const rowspan = span(attrs.rowspan);
      if (colspan || rowspan) out.attrs = { ...(colspan ? { colspan } : {}), ...(rowspan ? { rowspan } : {}) };
    }
    if (Array.isArray(node.content)) {
      const kids = node.content.map((c) => walk(c, depth + 1)).filter((c): c is RichNode => c !== null);
      if (kids.length) out.content = kids;
    }
    return out;
  };
  const doc = walk(input, 0);
  return doc && doc.type === "doc" ? doc : null;
}

const BLOCKS = new Set(["paragraph", "heading", "blockquote", "listItem", "codeBlock", "tableRow"]);

/** Plain-text copy of a document, one block per line (table cells joined with " | "). */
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
    else if (n.type === "image") cur += "[gambar]";
    else if (n.type === "tableCell" || n.type === "tableHeader") {
      if (cur) cur += " | ";
      for (const c of n.content ?? []) {
        for (const g of c.content ?? []) walk(g);
        cur += " ";
      }
    } else {
      for (const c of n.content ?? []) walk(c);
      if (BLOCKS.has(n.type)) flush();
    }
  };
  walk(doc);
  flush();
  return lines.join("\n");
}

/** Ids of the uploaded files shown inline as images. */
export function docImageIds(doc: RichNode | null): string[] {
  const ids: string[] = [];
  const walk = (n: RichNode) => {
    if (n.type === "image" && n.attrs?.src) ids.push(n.attrs.src.split("/").pop()!);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return [...new Set(ids)];
}

/** A document is empty when it has no text and no image. */
export const docIsEmpty = (doc: RichNode | null) => !docToText(doc).trim();

/**
 * The editor's document as plain objects, ready to send to a server action. The editor keeps `attrs`
 * in objects without a prototype, which React does not send: the server gets a stand-in it cannot
 * read. Images, links, text size, colour and alignment were lost that way, or the save failed.
 */
export const plainDoc = (doc: unknown): RichNode => JSON.parse(JSON.stringify(doc)) as RichNode;

/** A plain-text body as a document, one paragraph per line. */
export function textToDoc(text: string): RichNode {
  return {
    type: "doc",
    content: text.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
  };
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

import type { CSSProperties, ReactNode } from "react";
import type { RichNode } from "@/lib/rich";

function renderNode(n: RichNode, key: number, highlight?: (text: string) => ReactNode): ReactNode {
  const kids = n.content?.map((c, i) => renderNode(c, i, highlight));
  const align: CSSProperties | undefined = n.attrs?.textAlign ? { textAlign: n.attrs.textAlign as CSSProperties["textAlign"] } : undefined;
  switch (n.type) {
    case "text": {
      let out: ReactNode = highlight ? highlight(n.text ?? "") : n.text;
      for (const m of n.marks ?? []) {
        if (m.type === "bold") out = <strong>{out}</strong>;
        else if (m.type === "italic") out = <em>{out}</em>;
        else if (m.type === "strike") out = <s>{out}</s>;
        else if (m.type === "underline") out = <u>{out}</u>;
        else if (m.type === "code") out = <code>{out}</code>;
        else if (m.type === "textStyle") out = <span style={{ color: m.attrs?.color, fontSize: m.attrs?.fontSize }}>{out}</span>;
        else if (m.type === "link" && m.attrs?.href)
          out = (
            <a href={m.attrs.href} target="_blank" rel="noopener noreferrer nofollow">
              {out}
            </a>
          );
      }
      return <span key={key}>{out}</span>;
    }
    case "paragraph":
      return (
        <p key={key} style={align}>
          {kids}
        </p>
      );
    case "heading":
      return n.attrs?.level === 2 ? (
        <h2 key={key} style={align}>
          {kids}
        </h2>
      ) : (
        <h3 key={key} style={align}>
          {kids}
        </h3>
      );
    case "blockquote":
      return <blockquote key={key}>{kids}</blockquote>;
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{kids}</code>
        </pre>
      );
    case "horizontalRule":
      return <hr key={key} />;
    case "bulletList":
      return <ul key={key}>{kids}</ul>;
    case "orderedList":
      return <ol key={key}>{kids}</ol>;
    case "listItem":
      return <li key={key}>{kids}</li>;
    case "hardBreak":
      return <br key={key} />;
    case "image":
      return n.attrs?.src ? (
        <a key={key} href={n.attrs.src} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- private file behind the session cookie */}
          <img src={n.attrs.src} alt={n.attrs.alt ?? ""} loading="lazy" />
        </a>
      ) : null;
    case "table":
      return (
        <div key={key} className="rich-table">
          <table>
            <tbody>{kids}</tbody>
          </table>
        </div>
      );
    case "tableRow":
      return <tr key={key}>{kids}</tr>;
    case "tableHeader":
      return (
        <th key={key} colSpan={n.attrs?.colspan} rowSpan={n.attrs?.rowspan}>
          {kids}
        </th>
      );
    case "tableCell":
      return (
        <td key={key} colSpan={n.attrs?.colspan} rowSpan={n.attrs?.rowspan}>
          {kids}
        </td>
      );
    default:
      return null;
  }
}

/** Renders a stored document from its JSON, never from HTML. */
export function RichText({ doc, highlight, className }: { doc: RichNode | null; highlight?: (text: string) => ReactNode; className?: string }) {
  if (!doc?.content?.length) return null;
  return <div className={className ?? "rich text-sm leading-relaxed"}>{doc.content.map((n, i) => renderNode(n, i, highlight))}</div>;
}

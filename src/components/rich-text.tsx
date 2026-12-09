import type { ReactNode } from "react";
import type { RichNode } from "@/lib/rich";

function renderNode(n: RichNode, key: number): ReactNode {
  const kids = n.content?.map(renderNode);
  switch (n.type) {
    case "text": {
      let out: ReactNode = n.text;
      for (const m of n.marks ?? []) {
        if (m.type === "bold") out = <strong>{out}</strong>;
        else if (m.type === "italic") out = <em>{out}</em>;
        else if (m.type === "strike") out = <s>{out}</s>;
      }
      return <span key={key}>{out}</span>;
    }
    case "paragraph":
      return <p key={key}>{kids}</p>;
    case "heading":
      return <h3 key={key}>{kids}</h3>;
    case "blockquote":
      return <blockquote key={key}>{kids}</blockquote>;
    case "bulletList":
      return <ul key={key}>{kids}</ul>;
    case "orderedList":
      return <ol key={key}>{kids}</ol>;
    case "listItem":
      return <li key={key}>{kids}</li>;
    case "hardBreak":
      return <br key={key} />;
    default:
      return null;
  }
}

/** Renders a stored chronology document from its JSON, never from HTML. */
export function RichText({ doc }: { doc: RichNode | null }) {
  if (!doc?.content?.length) return null;
  return <div className="rich text-sm leading-relaxed">{doc.content.map(renderNode)}</div>;
}

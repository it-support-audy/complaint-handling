import assert from "node:assert/strict";
import { test } from "node:test";
import { docImageIds, plainDoc, sanitizeDoc } from "./rich";

const bare = (o: Record<string, unknown>) => Object.assign(Object.create(null), o);
const SRC = "/api/attachments/11111111-2222-4333-8444-555555555555";

/** Shaped like the editor's getJSON(): every attrs object has no prototype. */
const editorDoc = () => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      attrs: bare({ textAlign: "center" }),
      content: [
        { type: "text", text: "besar", marks: [{ type: "textStyle", attrs: bare({ color: "#B3261E", fontSize: "18px" }) }] },
        { type: "text", text: "tautan", marks: [{ type: "link", attrs: bare({ href: "https://example.com/a", target: "_blank" }) }] },
      ],
    },
    { type: "image", attrs: bare({ src: SRC, alt: null }) },
  ],
});

/** React only sends objects whose prototype is Object.prototype (or arrays). */
function allPlain(v: unknown): boolean {
  if (!v || typeof v !== "object") return true;
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === Array.prototype) && Object.values(v).every(allPlain);
}

test("plainDoc makes the editor's document safe to send to a server action", () => {
  assert.equal(allPlain(editorDoc()), false);
  assert.equal(allPlain(plainDoc(editorDoc())), true);
});

test("images and formatting survive the trip to storage", () => {
  const doc = sanitizeDoc(plainDoc(editorDoc()));
  assert.deepEqual(docImageIds(doc), [SRC.split("/").pop()]);
  assert.deepEqual(doc?.content?.[0], {
    type: "paragraph",
    attrs: { textAlign: "center" },
    content: [
      { type: "text", text: "besar", marks: [{ type: "textStyle", attrs: { color: "#B3261E", fontSize: "18px" } }] },
      { type: "text", text: "tautan", marks: [{ type: "link", attrs: { href: "https://example.com/a" } }] },
    ],
  });
});

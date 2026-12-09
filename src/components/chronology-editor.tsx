"use client";

import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useI18n } from "@/i18n/client";
import { templateDoc, type RichNode } from "@/lib/rich";
import { cn } from "./ui";

export function ChronologyEditor({ onChange }: { onChange: (doc: RichNode) => void }) {
  const { t } = useI18n();
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [3] },
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: false,
        underline: false,
      }),
    ],
    editorProps: { attributes: { class: "rich text-sm leading-relaxed", "aria-label": t("log.chrono") } },
    onUpdate: ({ editor }) => onChange(editor.getJSON() as RichNode),
  });

  const tools: { label: string; title: string; mark: string; run: () => void; cls?: string }[] = editor
    ? [
        { label: "B", title: "Bold", mark: "bold", run: () => editor.chain().focus().toggleBold().run(), cls: "font-extrabold" },
        { label: "I", title: "Italic", mark: "italic", run: () => editor.chain().focus().toggleItalic().run(), cls: "italic" },
        { label: "S", title: "Strikethrough", mark: "strike", run: () => editor.chain().focus().toggleStrike().run(), cls: "line-through" },
        { label: "H", title: "Heading", mark: "heading", run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
        { label: "❝", title: "Quote", mark: "blockquote", run: () => editor.chain().focus().toggleBlockquote().run() },
        { label: "•", title: "List", mark: "bulletList", run: () => editor.chain().focus().toggleBulletList().run() },
      ]
    : [];

  return (
    <div className="rounded-[12px] border border-line-strong bg-white">
      <div className="flex flex-wrap items-center gap-1 border-b border-line p-1.5">
        {tools.map((b) => (
          <button
            key={b.mark}
            type="button"
            title={b.title}
            aria-label={b.title}
            aria-pressed={editor?.isActive(b.mark) ?? false}
            onClick={b.run}
            className={cn("h-8 w-8 cursor-pointer rounded-lg text-sm", b.cls, editor?.isActive(b.mark) ? "bg-brand-soft text-brand-dark" : "text-soft hover:bg-chip")}
          >
            {b.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => editor?.chain().focus().insertContent(templateDoc().content ?? []).run()}
          className="ml-auto cursor-pointer rounded-full bg-chip px-3 py-1.5 text-xs font-bold text-soft hover:bg-line"
        >
          {t("log.template")}
        </button>
      </div>
      <EditorContent editor={editor} className="px-3.5 py-3" />
    </div>
  );
}

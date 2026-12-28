"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { useI18n } from "@/i18n/client";
import { FONT_SIZES, TEXT_COLORS, plainDoc, type RichNode } from "@/lib/rich";
import { cn } from "./ui";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export type RichEditorHandle = { clear: () => void; focus: () => void; insertText: (text: string) => void };

/** Uploads one image and returns its app URL, or an error key. */
async function uploadImage(file: File): Promise<{ src: string } | { error: string }> {
  if (!IMAGE_TYPES.includes(file.type)) return { error: "files.badType" };
  if (file.size > MAX_IMAGE_BYTES) return { error: "files.tooBig" };
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/attachments", { method: "POST", body }).catch(() => null);
  const json = res ? await res.json().catch(() => null) : null;
  if (!res?.ok || !json?.id) return { error: json?.error ?? "common.failed" };
  // The server goes by the content: a PDF with an image's name is a PDF.
  if (!IMAGE_TYPES.includes(json.mime)) return { error: "files.badType" };
  return { src: `/api/attachments/${json.id}` };
}

function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  image: "M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4M15 9.5h.01",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  italic: "M10 5h8M6 19h8M14 5l-4 14",
  underline: "M7 4v7a5 5 0 0 0 10 0V4M5 20h14",
  strike: "M5 12h14M16 6.5A4 4 0 0 0 12.5 5h-1A3.5 3.5 0 0 0 8 8.5c0 1.5 1 2.5 3 3M8 17.5A4 4 0 0 0 11.5 19h1a3.5 3.5 0 0 0 3.5-3.5",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  quote: "M7 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6",
  code: "M9 8l-4 4 4 4M15 8l4 4-4 4",
  bullet: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  ordered: "M10 6h10M10 12h10M10 18h10M4 5h1.5v4M4 9h3M4 14.5c0-1 2.5-1 2.5.5S4 17 4 19h3",
  table: "M4 5h16v14H4zM4 10h16M4 15h16M10 5v14",
  left: "M4 6h16M4 10h10M4 14h16M4 18h10",
  center: "M4 6h16M7 10h10M4 14h16M7 18h10",
  right: "M4 6h16M10 10h10M4 14h16M10 18h10",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  color: "M5 20h14M8 16l4-11 4 11M9.5 12h5",
  size: "M4 7V5h10v2M9 5v14M14 13v-2h6v2M17 11v8",
};

function ToolButton({ title, active, onClick, children, disabled }: { title: string; active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn("inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg px-1 text-sm disabled:cursor-not-allowed disabled:opacity-40", active ? "bg-brand-soft text-brand-dark" : "text-soft hover:bg-chip")}
    >
      {children}
    </button>
  );
}

/** Small pop-over menu anchored under a toolbar button. */
function Pop({ title, icon, children, active }: { title: string; icon: ReactNode; children: (close: () => void) => ReactNode; active?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <ToolButton title={title} active={active || open} onClick={() => setOpen((o) => !o)}>
        {icon}
      </ToolButton>
      {open ? (
        <>
          <span className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <span className="absolute top-9 left-0 z-40 flex min-w-[180px] flex-col gap-0.5 rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]">{children(() => setOpen(false))}</span>
        </>
      ) : null}
    </span>
  );
}

function MenuItem({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="cursor-pointer rounded-lg px-2.5 py-2 text-left text-[13px] font-semibold hover:bg-chip disabled:cursor-not-allowed disabled:opacity-40">
      {children}
    </button>
  );
}

function Toolbar({ editor, onImage, extra }: { editor: Editor; onImage: () => void; extra?: ReactNode }) {
  const { t } = useI18n();
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      link: e.isActive("link"),
      quote: e.isActive("blockquote"),
      code: e.isActive("code") || e.isActive("codeBlock"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      table: e.isActive("table"),
      center: e.isActive({ textAlign: "center" }),
      right: e.isActive({ textAlign: "right" }),
      color: (e.getAttributes("textStyle").color as string | undefined) ?? "",
      size: (e.getAttributes("textStyle").fontSize as string | undefined) ?? "",
    }),
  });
  const chain = () => editor.chain().focus();
  const setLink = () => {
    const prev = (editor.getAttributes("link").href as string | undefined) ?? "https://";
    const url = window.prompt(t("editor.linkPrompt"), prev);
    if (url === null) return;
    if (!url.trim() || url.trim() === "https://") return chain().extendMarkRange("link").unsetLink().run();
    if (!/^(https?:\/\/|mailto:)/i.test(url.trim())) return window.alert(t("editor.linkBad"));
    chain().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };
  const sep = <span className="mx-0.5 h-5 w-px bg-line" />;
  const sizeLabel: Record<string, string> = { "12px": t("editor.sizeSmall"), "14px": t("editor.sizeNormal"), "18px": t("editor.sizeLarge"), "24px": t("editor.sizeHuge") };

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-line p-1.5">
      <ToolButton title={t("editor.image")} onClick={onImage}>
        <Icon d={ICONS.image} />
      </ToolButton>
      {sep}
      <ToolButton title={t("editor.bold")} active={s.bold} onClick={() => chain().toggleBold().run()}>
        <Icon d={ICONS.bold} />
      </ToolButton>
      <ToolButton title={t("editor.italic")} active={s.italic} onClick={() => chain().toggleItalic().run()}>
        <Icon d={ICONS.italic} />
      </ToolButton>
      <ToolButton title={t("editor.underline")} active={s.underline} onClick={() => chain().toggleUnderline().run()}>
        <Icon d={ICONS.underline} />
      </ToolButton>
      <ToolButton title={t("editor.strike")} active={s.strike} onClick={() => chain().toggleStrike().run()}>
        <Icon d={ICONS.strike} />
      </ToolButton>
      <Pop title={t("editor.size")} icon={<Icon d={ICONS.size} />} active={Boolean(s.size)}>
        {(close) =>
          FONT_SIZES.map((size) => (
            <MenuItem
              key={size}
              onClick={() => {
                if (size === "14px") chain().unsetFontSize().run();
                else chain().setFontSize(size).run();
                close();
              }}
            >
              <span style={{ fontSize: size }}>{sizeLabel[size]}</span>
            </MenuItem>
          ))
        }
      </Pop>
      <Pop title={t("editor.color")} icon={<span className="flex flex-col items-center"><Icon d={ICONS.color} size={14} /><span className="mt-[-1px] h-[3px] w-4 rounded" style={{ background: s.color || "#1F2A30" }} /></span>}>
        {(close) => (
          <span className="grid grid-cols-4 gap-1.5 p-1">
            {TEXT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                title={c}
                aria-label={c}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (c === TEXT_COLORS[0]) chain().unsetColor().run();
                  else chain().setColor(c).run();
                  close();
                }}
                className={cn("h-7 w-7 cursor-pointer rounded-full border-2", s.color === c ? "border-ink" : "border-white")}
                style={{ background: c }}
              />
            ))}
          </span>
        )}
      </Pop>
      {sep}
      <ToolButton title={t("editor.link")} active={s.link} onClick={setLink}>
        <Icon d={ICONS.link} />
      </ToolButton>
      <ToolButton title={t("editor.quote")} active={s.quote} onClick={() => chain().toggleBlockquote().run()}>
        <Icon d={ICONS.quote} />
      </ToolButton>
      <ToolButton title={t("editor.code")} active={s.code} onClick={() => chain().toggleCode().run()}>
        <Icon d={ICONS.code} />
      </ToolButton>
      {sep}
      <ToolButton title={t("editor.bullet")} active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
        <Icon d={ICONS.bullet} />
      </ToolButton>
      <ToolButton title={t("editor.ordered")} active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
        <Icon d={ICONS.ordered} />
      </ToolButton>
      <Pop title={t("editor.table")} icon={<Icon d={ICONS.table} />} active={s.table}>
        {(close) => (
          <>
            <MenuItem onClick={() => (chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), close())}>{t("editor.tableInsert")}</MenuItem>
            <MenuItem disabled={!s.table} onClick={() => (chain().addRowAfter().run(), close())}>{t("editor.rowAdd")}</MenuItem>
            <MenuItem disabled={!s.table} onClick={() => (chain().addColumnAfter().run(), close())}>{t("editor.colAdd")}</MenuItem>
            <MenuItem disabled={!s.table} onClick={() => (chain().deleteRow().run(), close())}>{t("editor.rowDel")}</MenuItem>
            <MenuItem disabled={!s.table} onClick={() => (chain().deleteColumn().run(), close())}>{t("editor.colDel")}</MenuItem>
            <MenuItem disabled={!s.table} onClick={() => (chain().deleteTable().run(), close())}>{t("editor.tableDel")}</MenuItem>
          </>
        )}
      </Pop>
      <Pop title={t("editor.align")} icon={<Icon d={s.center ? ICONS.center : s.right ? ICONS.right : ICONS.left} />}>
        {(close) =>
          (["left", "center", "right"] as const).map((a) => (
            <MenuItem key={a} onClick={() => (chain().setTextAlign(a).run(), close())}>
              <span className="inline-flex items-center gap-2">
                <Icon d={ICONS[a]} /> {t(`editor.align_${a}`)}
              </span>
            </MenuItem>
          ))
        }
      </Pop>
      <Pop title={t("editor.more")} icon={<Icon d={ICONS.more} />}>
        {(close) => (
          <>
            <MenuItem onClick={() => (chain().toggleHeading({ level: 3 }).run(), close())}>{t("editor.heading")}</MenuItem>
            <MenuItem onClick={() => (chain().toggleCodeBlock().run(), close())}>{t("editor.codeBlock")}</MenuItem>
            <MenuItem onClick={() => (chain().setHorizontalRule().run(), close())}>{t("editor.hr")}</MenuItem>
            <MenuItem onClick={() => (chain().unsetAllMarks().clearNodes().run(), close())}>{t("editor.clear")}</MenuItem>
            <MenuItem onClick={() => (chain().undo().run(), close())}>{t("editor.undo")}</MenuItem>
            <MenuItem onClick={() => (chain().redo().run(), close())}>{t("editor.redo")}</MenuItem>
          </>
        )}
      </Pop>
      {extra}
    </div>
  );
}

/**
 * Rich text editor used for the chronology and the conversation: formatting, links, lists,
 * tables, alignment, and images (button, paste or drop; uploaded as attachments).
 */
export const RichEditor = forwardRef<
  RichEditorHandle,
  { onChange: (doc: RichNode) => void; label: string; placeholder?: string; minHeight?: number; toolbarExtra?: (editor: Editor) => ReactNode; initial?: RichNode | null }
>(function RichEditor({ onChange, label, placeholder, minHeight = 180, toolbarExtra, initial }, ref) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const insertFiles = async (ed: Editor, files: File[], pos?: number) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return false;
    setBusy(true);
    setError("");
    for (const file of images.slice(0, 10)) {
      const res = await uploadImage(file);
      if ("error" in res) setError(t(res.error));
      else if (pos !== undefined) ed.chain().focus().insertContentAt(pos, { type: "image", attrs: { src: res.src } }).run();
      else ed.chain().focus().setImage({ src: res.src }).run();
    }
    setBusy(false);
    return true;
  };

  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    immediatelyRender: false,
    content: initial ?? undefined,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"] } }),
      TextStyle,
      Color,
      FontSize,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Image.configure({ inline: false, allowBase64: false }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    editorProps: {
      attributes: { class: "rich text-sm leading-relaxed", "aria-label": label, style: `min-height:${minHeight}px`, ...(placeholder ? { "data-placeholder": placeholder } : {}) },
      handlePaste: (view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (!files.some((f) => f.type.startsWith("image/")) || !editorRef.current) return false;
        event.preventDefault();
        void insertFiles(editorRef.current, files);
        return true;
      },
      handleDrop: (view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (!files.some((f) => f.type.startsWith("image/")) || !editorRef.current) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void insertFiles(editorRef.current, files, pos);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => onChange(plainDoc(e.getJSON())),
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useImperativeHandle(ref, () => ({
    clear: () => editor?.commands.clearContent(true),
    focus: () => editor?.commands.focus("end"),
    insertText: (text: string) => editor?.chain().focus("end").insertContent(text).run(),
  }));

  return (
    <div className="rounded-[12px] border border-line-strong bg-white">
      {editor ? <Toolbar editor={editor} onImage={() => fileInput.current?.click()} extra={toolbarExtra?.(editor)} /> : <div className="h-[45px] border-b border-line" />}
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={IMAGE_TYPES.join(",")}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (editor) void insertFiles(editor, list);
        }}
      />
      <EditorContent editor={editor} className="px-3.5 py-3" />
      {busy || error ? <p className={cn("m-0 px-3.5 pb-2 text-xs", error ? "text-[#B3261E]" : "text-muted")}>{error || t("files.uploading")}</p> : null}
    </div>
  );
});

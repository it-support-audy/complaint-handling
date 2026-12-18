"use client";

import { useI18n } from "@/i18n/client";
import { templateDoc, type RichNode } from "@/lib/rich";
import { RichEditor } from "./rich-editor";

/** The chronology editor of "Log a complaint": the full editor plus the SOAP template button. */
export function ChronologyEditor({ onChange, initial }: { onChange: (doc: RichNode) => void; initial?: RichNode | null }) {
  const { t } = useI18n();
  return (
    <RichEditor
      label={t("log.chrono")}
      onChange={onChange}
      initial={initial}
      toolbarExtra={(editor) => (
        <button
          type="button"
          onClick={() => editor.chain().focus().insertContent(templateDoc().content ?? []).run()}
          className="ml-auto cursor-pointer rounded-full bg-chip px-3 py-1.5 text-xs font-bold text-soft hover:bg-line"
        >
          {t("log.template")}
        </button>
      )}
    />
  );
}

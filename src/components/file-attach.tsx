"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import { cn } from "./ui";

export type Attachment = { id: string; name: string; size: number; mime: string };

const MAX_FILES = 5;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

export const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** "Attach file": uploads straight away and keeps the ids; the form sends the ids along. */
export function FileAttach({ value, onChange, className }: { value: Attachment[]; onChange: (files: Attachment[]) => void; className?: string }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError("");
    setBusy(true);
    const added: Attachment[] = [];
    for (const file of [...list].slice(0, MAX_FILES - value.length)) {
      if (file.size > MAX_BYTES) {
        setError(t("files.tooBig"));
        continue;
      }
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/attachments", { method: "POST", body }).catch(() => null);
      const json = res ? await res.json().catch(() => null) : null;
      if (!res?.ok || !json?.id) setError(t(json?.error ?? "common.failed"));
      else added.push(json as Attachment);
    }
    onChange([...value, ...added]);
    setBusy(false);
    if (input.current) input.current.value = "";
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {value.map((f) => (
        <span key={f.id} className="inline-flex items-center gap-1.5 rounded-full bg-chip py-1 pr-1.5 pl-3 text-xs font-semibold">
          📎 {f.name} <span className="text-muted">{fmtSize(f.size)}</span>
          <button type="button" aria-label={`${t("case.remove")} ${f.name}`} onClick={() => onChange(value.filter((x) => x.id !== f.id))} className="h-6 w-6 cursor-pointer rounded-full hover:bg-white">
            ×
          </button>
        </span>
      ))}
      {value.length < MAX_FILES ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 sm:min-h-8 rounded-full border border-dashed border-line-strong px-3 text-xs font-bold text-soft disabled:opacity-60"
        >
          📎 {busy ? t("files.uploading") : t("files.attach")}
        </button>
      ) : null}
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => upload(e.target.files)} />
      {error ? <span className="text-xs font-bold text-special">{error}</span> : null}
    </div>
  );
}

/** Files on a post or complaint, as download links. */
export function AttachmentList({ files }: { files: Attachment[] }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((f) => (
        <a key={f.id} href={`/api/attachments/${f.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-chip">
          {f.mime === "application/pdf" ? "📄" : "🖼️"} {f.name} <span className="text-muted">{fmtSize(f.size)}</span>
        </a>
      ))}
    </div>
  );
}

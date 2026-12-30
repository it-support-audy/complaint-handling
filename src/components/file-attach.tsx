"use client";

import { useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import { MAX_FILE_BYTES, MAX_FILES, MAX_VIDEO_BYTES, VIDEO_CHUNK } from "@/lib/attach";
import { videoType } from "@/lib/file-type";
import { cn } from "./ui";

export type Attachment = { id: string; name: string; size: number; mime: string };

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm,video/quicktime,.mov";

export const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const isVideo = (mime: string) => mime.startsWith("video/");

/** "Attach file": uploads straight away and keeps the ids; the form sends the ids along. */
export function FileAttach({ value, onChange, className }: { value: Attachment[]; onChange: (files: Attachment[]) => void; className?: string }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState("");

  /** A small file (image, PDF): one request, stored in the database. */
  const uploadFile = async (file: File): Promise<Attachment | null> => {
    if (file.size > MAX_FILE_BYTES) return (setError(t("files.tooBig")), null);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/attachments", { method: "POST", body }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    if (!res?.ok || !json?.id) return (setError(t(json?.error ?? "common.failed")), null);
    return json as Attachment;
  };

  const videoMime = (file: File) => (file.type.startsWith("video/") ? file.type : "video/mp4");

  /** A video: sent to Google Drive in chunks, with progress, so 50 MB gets past the request-size limit. */
  const uploadVideo = async (file: File): Promise<Attachment | null> => {
    if (!videoType(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) return (setError(t("files.badTypeVideo")), null);
    if (file.size > MAX_VIDEO_BYTES) return (setError(t("files.tooBigVideo")), null);
    const begin = await fetch("/api/attachments/video", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, size: file.size, mime: videoMime(file) }) }).catch(() => null);
    const s = begin ? await begin.json().catch(() => null) : null;
    if (!begin?.ok || !s?.uploadUrl) return (setError(t(s?.error ?? "common.failed") + (s?.detail ? ` (${s.detail})` : ` (HTTP ${begin?.status ?? "?"})`)), null);
    const step = s.chunkSize ?? VIDEO_CHUNK;
    setPct(0);
    for (let off = 0; off < file.size; off += step) {
      const end = Math.min(off + step, file.size);
      const slice = new Uint8Array(await file.slice(off, end).arrayBuffer());
      const res = await fetch("/api/attachments/video", { method: "PATCH", headers: { "X-Attachment-Id": s.id, "X-Upload-Url": s.uploadUrl, "Content-Range": `bytes ${off}-${end - 1}/${file.size}` }, body: slice }).catch(() => null);
      const j = res ? await res.json().catch(() => null) : null;
      if (!res?.ok) return (setError(t(j?.error ?? "common.failed") + (j?.detail ? ` (${j.detail})` : ` (HTTP ${res?.status ?? "?"})`)), null);
      setPct(Math.round((end / file.size) * 100));
      if (j?.done) return { id: j.id, name: j.name, size: j.size, mime: j.mime } as Attachment;
    }
    return (setError(t("common.failed")), null);
  };

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError("");
    setBusy(true);
    const added: Attachment[] = [];
    for (const file of [...list].slice(0, MAX_FILES - value.length - added.length)) {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      const got = videoType(head) ? await uploadVideo(file) : await uploadFile(file);
      if (got) added.push(got);
      setPct(null);
    }
    onChange([...value, ...added]);
    setBusy(false);
    setPct(null);
    if (input.current) input.current.value = "";
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {value.map((f) => (
        <span key={f.id} className="inline-flex items-center gap-1.5 rounded-full bg-chip py-1 pr-1.5 pl-3 text-xs font-semibold">
          {isVideo(f.mime) ? "🎬" : "📎"} {f.name} <span className="text-muted">{fmtSize(f.size)}</span>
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
          📎 {busy ? (pct === null ? t("files.uploading") : t("files.uploadingVideo", { pct })) : t("files.attach")}
        </button>
      ) : null}
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => upload(e.target.files)} />
      {error ? <span className="text-xs font-bold text-special">{error}</span> : null}
    </div>
  );
}

/** Files on a post or complaint: a player for video, a download link for the rest. */
export function AttachmentList({ files }: { files: Attachment[] }) {
  if (!files.length) return null;
  const videos = files.filter((f) => isVideo(f.mime));
  const rest = files.filter((f) => !isVideo(f.mime));
  return (
    <div className="flex flex-col gap-2">
      {videos.map((f) => (
        <div key={f.id} className="flex max-w-md flex-col gap-1">
          {/* A private file behind the session cookie; streamed with range requests from the download route. */}
          <video controls preload="metadata" className="w-full rounded-lg bg-black" src={`/api/attachments/${f.id}`}>
            <a href={`/api/attachments/${f.id}`}>{f.name}</a>
          </video>
          <span className="text-xs text-muted">
            🎬 {f.name} · {fmtSize(f.size)}
          </span>
        </div>
      ))}
      {rest.length ? (
        <div className="flex flex-wrap gap-2">
          {rest.map((f) => (
            <a key={f.id} href={`/api/attachments/${f.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-chip">
              {f.mime === "application/pdf" ? "📄" : "🖼️"} {f.name} <span className="text-muted">{fmtSize(f.size)}</span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Avatar, Button, ErrorNote, Field, Modal, btnCls, cn, inputCls } from "@/components/ui";
import { SearchSelect } from "@/components/search-select";
import { useI18n } from "@/i18n/client";
import { callOutAction } from "@/server/actions/complaints";
import { pingOptionsAction, pingSomeoneAction, type PingOptions } from "@/server/actions/pings";

/** Loads the dialog's people and cases once, the first time it is needed. */
function usePingOptions(enabled: boolean) {
  const [opts, setOpts] = useState<PingOptions | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || opts) return;
    let live = true;
    pingOptionsAction()
      .then((o) => live && (o ? setOpts(o) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [enabled, opts]);
  return { opts, failed };
}

/** The "Ping someone" dialog: pick people, optionally a case, and write a message. */
export function PingDialog({ opts, preset, onClose }: { opts: PingOptions; preset: string[]; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>(preset);
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const needle = q.trim().toLowerCase();
  const shown = opts.people.filter((p) => picked.includes(p.id) || !needle || p.name.toLowerCase().includes(needle) || p.roleName.toLowerCase().includes(needle));
  const caseOptions = opts.cases.map((c) => ({ value: c.code, label: `${c.code} · ${c.summary}` }));
  const canSend = picked.length > 0 && (code !== "" || note.trim() !== "") && !pending;

  const send = () =>
    start(async () => {
      const res = code ? await callOutAction(code, picked, note) : await pingSomeoneAction(picked, note);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      setMsg({ ok: true, text: t("case.coSent", { names: res.names.join(", ") }) });
      setPicked([]);
      setNote("");
      router.refresh();
    });

  return (
    <Modal title={t("ping.title")} sub={t("ping.sub")} onClose={onClose}>
      <div className="flex flex-col gap-3.5">
        <input className={inputCls} value={q} placeholder={t("case.coSearch")} aria-label={t("case.coSearch")} onChange={(e) => setQ(e.target.value)} />
        <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-xl border border-line p-1.5">
          {shown.length === 0 ? <p className="m-0 p-2 text-sm text-muted">{t("ping.nobody")}</p> : null}
          {shown.map((p) => {
            const on = picked.includes(p.id);
            return (
              <label key={p.id} className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-sm hover:bg-chip", on && "bg-brand-soft")}>
                <input type="checkbox" className="h-4 w-4 accent-[#0B7F70]" checked={on} onChange={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])} />
                <Avatar name={p.name} size={28} />
                <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                <span className="text-xs text-muted">{p.roleName}</span>
              </label>
            );
          })}
        </div>
        {opts.cases.length ? (
          <Field label={t("ping.case")} hint={code ? t("ping.caseHint") : undefined}>
            <SearchSelect label={t("ping.case")} value={code} options={caseOptions} onChange={setCode} allowEmpty emptyLabel={t("ping.noCase")} />
          </Field>
        ) : null}
        <Field label={t("case.coMsg")} required={!code}>
          <textarea className={cn(inputCls, "!h-24 py-2")} value={note} maxLength={1000} placeholder={t("ping.ph")} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {msg?.ok ? <span className="text-[13px] font-bold text-ok">{msg.text}</span> : <ErrorNote>{msg?.text}</ErrorNote>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button disabled={!canSend} onClick={send}>
            {t("case.coSend")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** "Ping someone" row at the top of the Pings popover, as in the mockup. */
export function PingSomeone({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useI18n();
  const { opts, failed } = usePingOptions(true);
  const [preset, setPreset] = useState<string[] | null>(null);
  const byId = new Map(opts?.people.map((p) => [p.id, p]) ?? []);
  /** "Annisa Rahma" → "Annisa", "drg. Nadia Putri" → "drg. Nadia" (as in the mockup). */
  const first = (name: string) => {
    const w = name.trim().split(/\s+/);
    return /^(drg|dr|bpk|ibu)\.?$/i.test(w[0] ?? "") ? w.slice(0, 2).join(" ") : (w[0] ?? "");
  };
  if (failed) return null;
  return (
    <div className="flex flex-col gap-2 border-b border-line px-2.5 pt-2 pb-3">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-extrabold">{t("ping.title")}</span>
        <Link href="/pings" onClick={onNavigate} className="text-xs font-semibold text-brand-dark underline">
          {t("ping.viewAll")}
        </Link>
      </div>
      <div role="group" aria-label={t("ping.title")} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pt-0.5 pb-2 [scrollbar-width:thin]">
        <button type="button" disabled={!opts} onClick={() => setPreset([])} className="flex w-[58px] flex-none cursor-pointer flex-col items-center gap-1 disabled:opacity-50">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-brand text-xl font-bold text-brand">+</span>
          <span className="text-xs font-semibold text-brand-dark">{t("ping.ping")}</span>
        </button>
        {opts
          ? opts.quick.map((id) => {
              const p = byId.get(id);
              if (!p) return null;
              return (
                <button key={id} type="button" title={`${p.name} · ${p.roleName}`} onClick={() => setPreset([id])} className="flex w-[58px] flex-none cursor-pointer flex-col items-center gap-1">
                  <Avatar name={p.name} size={44} />
                  <span className="line-clamp-2 w-full text-center text-xs leading-tight break-words text-soft">{first(p.name)}</span>
                </button>
              );
            })
          : Array.from({ length: 5 }, (_, i) => <span key={i} className="mx-[7px] h-11 w-11 flex-none animate-pulse rounded-full bg-chip" />)}
      </div>
      {opts ? (
        <p className="m-0 flex items-center gap-2 text-xs text-muted">
          <span aria-hidden="true" className={cn("h-2 w-2 flex-none rounded-full", opts.gchat ? "bg-ok" : "bg-line-strong")} />
          {t(opts.gchat ? "ping.chatOn" : "ping.chatOff")}
        </p>
      ) : null}
      {opts && preset ? <PingDialog opts={opts} preset={preset} onClose={() => setPreset(null)} /> : null}
    </div>
  );
}

/** Button that opens the dialog (used on the Pings page). */
export function PingButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { opts, failed } = usePingOptions(open);
  return (
    <>
      <button type="button" className={btnCls("primary")} onClick={() => setOpen(true)}>
        + {t("ping.title")}
      </button>
      {open && failed ? <ErrorNote>{t("common.forbidden")}</ErrorNote> : null}
      {open && opts ? <PingDialog opts={opts} preset={[]} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

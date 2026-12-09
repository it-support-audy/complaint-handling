"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorNote, Field, Modal, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { callOutAction, joinCaseAction } from "@/server/actions/complaints";

export type CallOutPerson = { id: string; name: string; roleName: string };
type Target = { code: string; memberIds: string[] };

const Ctx = createContext<((target: Target) => void) | null>(null);

/**
 * Holds the one call-out dialog of a page. Any `CallOutTrigger` below it opens the dialog
 * for its case, so the list of people is sent to the browser once, not once per case.
 */
export function CallOutHost({ people, meId, children }: { people: CallOutPerson[]; meId: string; children: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const [target, setTarget] = useState<Target | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const open = (next: Target) => {
    setTarget(next);
    setPicked([]);
    setNote("");
    setQ("");
    setMsg(null);
  };
  const needle = q.trim().toLowerCase();
  const shown = people.filter((p) => p.id !== meId && (!needle || p.name.toLowerCase().includes(needle) || p.roleName.toLowerCase().includes(needle)));

  const send = () =>
    target &&
    start(async () => {
      const res = await callOutAction(target.code, picked, note);
      if (!res.ok) return setMsg({ ok: false, text: t(res.error) });
      setMsg({ ok: true, text: res.names.length ? t("case.coSent", { names: res.names.join(", ") }) : t("case.coNone") });
      setTarget({ ...target, memberIds: [...target.memberIds, ...picked] });
      setPicked([]);
      setNote("");
      router.refresh();
    });

  return (
    <Ctx.Provider value={open}>
      {children}
      {target ? (
        <Modal title={`${t("case.callOut")} · ${target.code}`} sub={t("case.coWho")} onClose={() => setTarget(null)}>
          <div className="flex flex-col gap-3.5">
            <input className={inputCls} value={q} placeholder={t("case.coSearch")} aria-label={t("case.coSearch")} onChange={(e) => setQ(e.target.value)} />
            <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto rounded-xl border border-line p-1.5">
              {shown.map((p) => {
                const inCase = target.memberIds.includes(p.id);
                const on = picked.includes(p.id);
                return (
                  <label key={p.id} className={cn("flex min-h-10 items-center gap-2.5 rounded-lg px-2 text-sm", inCase ? "text-muted" : "cursor-pointer hover:bg-chip", on && "bg-brand-soft")}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#0B7F70]"
                      checked={on || inCase}
                      disabled={inCase}
                      onChange={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
                    <span className="text-xs text-muted">{inCase ? t("case.inCaseAlready") : p.roleName}</span>
                  </label>
                );
              })}
            </div>
            <Field label={t("case.coMsg")}>
              <textarea className={cn(inputCls, "!h-20 py-2")} value={note} maxLength={1000} placeholder={t("case.coPh")} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {msg?.ok ? <span className="text-[13px] font-bold text-ok">{msg.text}</span> : <ErrorNote>{msg?.text}</ErrorNote>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setTarget(null)}>
                {t("common.close")}
              </Button>
              <Button disabled={!picked.length || pending} onClick={send}>
                {t("case.coSend")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </Ctx.Provider>
  );
}

export function CallOutTrigger({ code, memberIds, className }: { code: string; memberIds: string[]; className?: string }) {
  const { t } = useI18n();
  const open = useContext(Ctx);
  if (!open) return null;
  return (
    <button type="button" className={className ?? btnCls("outline", "sm")} onClick={() => open({ code, memberIds })}>
      + {t("case.callOut")}
    </button>
  );
}

/** "Join case": the answer to a call out. */
export function JoinCaseButton({ code }: { code: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await joinCaseAction(code);
          if (!res.ok) window.alert(t(res.error));
          router.refresh();
        })
      }
    >
      {t("case.joinCase")}
    </Button>
  );
}

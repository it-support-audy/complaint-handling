"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ErrorNote, Modal, btnCls, cn } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { importPatientsAction, notifyRaportAction, setPatientsAction } from "@/server/actions/reports";

export function PatientsInput({ branchId, month, value, typed }: { branchId: string; month: string; value: number; typed: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [v, setV] = useState(String(value));
  const save = () => {
    const n = v.trim() === "" ? null : Math.max(0, Math.round(Number(v) || 0));
    if (n === value && typed) return;
    if (n === null && !typed) return setV(String(value));
    start(async () => {
      await setPatientsAction(branchId, month, n);
      router.refresh();
    });
  };
  return (
    <input
      type="number"
      min={0}
      value={v}
      disabled={busy}
      title={typed ? t("raport.typed") : t("raport.auto")}
      aria-label={t("raport.cPat")}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && save()}
      className={cn("h-8 w-20 rounded-lg border px-2 text-center text-[13px]", typed ? "border-brand bg-brand-soft font-bold" : "border-dashed border-line-strong bg-white")}
    />
  );
}

export function NotifyButton({ month, summaries }: { month: string; summaries: { branchId: string; text: string }[] }) {
  const { t } = useI18n();
  const [busy, start] = useTransition();
  const [sent, setSent] = useState<number | null>(null);
  return (
    <button
      type="button"
      className={btnCls(sent === null ? "primary" : "outline", "sm")}
      disabled={busy || !summaries.length}
      onClick={() =>
        start(async () => {
          const res = await notifyRaportAction(month, summaries);
          setSent(res.ok ? res.sent : 0);
        })
      }
    >
      {sent === null ? t("raport.notify") : t("raport.notified", { n: sent })}
    </button>
  );
}

/** Import of the number of patients (CSV: Cabang, Jumlah pasien) for the shown month. */
export function PatientsImport({ month, monthText, branches }: { month: string; monthText: string; branches: string[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const template = () => {
    const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = ["Cabang,Jumlah pasien", ...branches.map((b) => `${esc(b)},`)].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `jumlah-pasien-${month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <button type="button" className={btnCls("outline", "sm")} onClick={() => (setOpen(true), setMsg(""), setErr(""))}>
        {t("raport.importBtn")}
      </button>
      {open ? (
        <Modal title={t("raport.importTitle", { month: monthText })} sub={t("raport.importHint")} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3">
            <button type="button" className={btnCls("ghost", "sm") + " self-start"} onClick={template}>
              {t("survey.template")}
            </button>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              className="text-sm"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setMsg("");
                setErr("");
                start(async () => {
                  const res = await importPatientsAction(month, await f.text());
                  if (res.ok) {
                    setMsg(t("raport.imported", { n: res.imported, skip: res.skipped }));
                    router.refresh();
                  } else setErr(t(res.error));
                });
              }}
            />
            {msg ? <span className="text-[13px] font-semibold text-ok">{msg}</span> : null}
            {err ? <ErrorNote>{err}</ErrorNote> : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

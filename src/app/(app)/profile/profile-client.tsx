"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ErrorNote, Field, btnCls, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { LEAVE_REASONS } from "@/lib/domain";
import { addLeaveAction, deleteLeaveAction, saveEmergencyAction, setWeeklyOffAction } from "@/server/actions/profile";

export function WeeklyOff({ days, value, locked }: { days: string[]; value: number[]; locked: number[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [v, setV] = useState(value);
  return (
    <div className="flex flex-wrap gap-2">
      {days.map((label, i) => {
        const isLocked = locked.includes(i);
        const on = isLocked || v.includes(i);
        return (
          <button
            key={label}
            type="button"
            aria-pressed={on}
            disabled={busy || isLocked}
            onClick={() => {
              const next = on ? v.filter((d) => d !== i) : [...v, i];
              setV(next);
              start(async () => {
                await setWeeklyOffAction(next);
                router.refresh();
              });
            }}
            className={cn(
              "h-11 w-14 cursor-pointer rounded-xl text-sm font-bold disabled:cursor-not-allowed",
              on ? "bg-warn-soft text-warn" : "border border-line-strong bg-white text-soft",
              isLocked && "opacity-80",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function LeaveForm({ today }: { today: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [f, setF] = useState({ from: "", to: "", reason: "annual" as string });
  const [err, setErr] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-2.5 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
        <Field label={t("profile.from")}>
          <input type="date" className={inputCls} min={today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </Field>
        <Field label={t("profile.to")}>
          <input type="date" className={inputCls} min={f.from || today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </Field>
        <Field label={t("profile.reason")}>
          <select className={inputCls} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>
            {LEAVE_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`profile.reasons.${r}`)}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className={btnCls("primary")}
          disabled={busy || !f.from}
          onClick={() =>
            start(async () => {
              const res = await addLeaveAction(f.from, f.to || f.from, f.reason);
              if (!res.ok) return setErr(t(res.error));
              setErr("");
              setF({ from: "", to: "", reason: f.reason });
              router.refresh();
            })
          }
        >
          {t("profile.add")}
        </button>
      </div>
      {err ? <ErrorNote>{err}</ErrorNote> : null}
    </div>
  );
}

export function LeaveDelete({ id }: { id: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <button
      type="button"
      className={btnCls("ghost", "sm") + " ml-auto"}
      disabled={busy}
      onClick={() =>
        start(async () => {
          await deleteLeaveAction(id);
          router.refresh();
        })
      }
    >
      {t("common.delete")}
    </button>
  );
}

export function EmergencyForm({ name, wa }: { name: string; wa: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [f, setF] = useState({ name, wa });
  const [msg, setMsg] = useState("");
  return (
    <div className="flex flex-col gap-2">
      <Field label={t("profile.urgName")}>
        <input className={inputCls} value={f.name} onChange={(e) => (setF({ ...f, name: e.target.value }), setMsg(""))} />
      </Field>
      <Field label="WhatsApp">
        <input className={inputCls} value={f.wa} placeholder="+62 …" onChange={(e) => (setF({ ...f, wa: e.target.value }), setMsg(""))} />
      </Field>
      <div className="flex items-center gap-2">
        {msg ? <span className="text-[13px] font-semibold text-ok">{msg}</span> : null}
        <button
          type="button"
          className={btnCls("primary", "sm") + " ml-auto"}
          disabled={busy}
          onClick={() =>
            start(async () => {
              const res = await saveEmergencyAction(f.name, f.wa);
              setMsg(res.ok ? t("common.saved") : t(res.error));
              router.refresh();
            })
          }
        >
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { btnCls, cn } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { notifyRaportAction, setPositiveAction } from "@/server/actions/reports";

export function PositiveInput({ branchId, month, value, typed }: { branchId: string; month: string; value: number; typed: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [v, setV] = useState(String(value));
  const save = () => {
    const n = v.trim() === "" ? null : Math.max(0, Math.round(Number(v) || 0));
    if (n === value && typed) return;
    start(async () => {
      await setPositiveAction(branchId, month, n);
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
      aria-label={t("raport.cPos")}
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

"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Field, Modal, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { VOUCHER_TYPES, rupiah, type VoucherType } from "@/lib/domain";
import { approverFor } from "@/lib/rbac";
import { decideCompensationAction, finishCompensationAction, requestCompensationAction } from "@/server/actions/compensation";

export type CompItem = {
  id: string;
  type: "refund" | "voucher";
  status: "pending" | "approved" | "rejected" | "done";
  total: number;
  detail: string;
  reason: string;
  requester: string;
  time: string;
  approver: "area" | "patrel" | "ceo";
  decidedBy: string | null;
  decisionNote: string | null;
  handledBy: string | null;
  canDecide: boolean;
  canFinish: boolean;
};

const STATUS_TONE = { pending: "warn", approved: "brand", rejected: "special", done: "ok" } as const;

export function CompensationCard({ code, items, canRequest }: { code: string; items: CompItem[]; canRequest: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [form, setForm] = useState(false);
  const [deciding, setDeciding] = useState<{ id: string; approve: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(t(res.error));
      setError("");
      after?.();
      router.refresh();
    });

  return (
    <Card className="flex flex-col gap-3 !p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-base font-extrabold">{t("comp.title")}</h2>
        {canRequest ? (
          <Button size="sm" variant="outline" onClick={() => setForm(true)}>
            + {t("comp.request")}
          </Button>
        ) : null}
      </div>
      {items.length === 0 ? <span className="text-[13px] text-muted">{t("comp.none")}</span> : null}
      {items.map((c) => {
        const step = c.status === "pending" ? 2 : c.status === "approved" ? 3 : c.status === "done" ? 4 : 2;
        return (
          <div key={c.id} className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold">{t(`comp.type.${c.type}`)}</span>
              <Pill tone={STATUS_TONE[c.status]} className="!py-0.5 !text-[11px] max-sm:!text-xs">
                {t(`comp.status.${c.status}`)}
              </Pill>
              <span className="ml-auto text-sm font-extrabold">{rupiah(c.total)}</span>
            </div>
            <span className="text-xs text-soft">{c.detail}</span>
            <span className="text-xs text-muted">
              “{c.reason}” · {c.requester} · {c.time}
            </span>
            <ol className="m-0 flex list-none flex-wrap gap-1 p-0 text-[11px] max-sm:text-xs font-bold">
              {[t("comp.step1"), t(`comp.appr.${c.approver}`), t(c.type === "refund" ? "comp.step3fin" : "comp.step3mkt")].map((label, i) => (
                <li key={label} className={cn("rounded-full px-2 py-0.5", c.status === "rejected" && i === 1 ? "bg-special-soft text-special" : i + 1 < step ? "bg-ok-soft text-ok" : i + 1 === step ? "bg-[#FFF3D6] text-warn" : "bg-chip text-muted")}>
                  {i + 1}. {label}
                </li>
              ))}
            </ol>
            {c.decidedBy ? (
              <span className="text-xs text-muted">
                {t(c.status === "rejected" ? "comp.rejectedBy" : "comp.approvedBy", { name: c.decidedBy })}
                {c.decisionNote ? ` — “${c.decisionNote}”` : ""}
              </span>
            ) : null}
            {c.handledBy ? <span className="text-xs text-muted">{t("comp.doneBy", { name: c.handledBy })}</span> : null}
            {c.canDecide ? (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setDeciding({ id: c.id, approve: true })} disabled={pending}>
                  {t("comp.approve")}
                </Button>
                <Button size="sm" variant="outline" className="!text-special" onClick={() => setDeciding({ id: c.id, approve: false })} disabled={pending}>
                  {t("comp.reject")}
                </Button>
              </div>
            ) : null}
            {c.canFinish ? (
              <Button size="sm" className="self-start" onClick={() => run(() => finishCompensationAction(c.id))} disabled={pending}>
                {t(c.type === "refund" ? "comp.finishFin" : "comp.finishMkt")}
              </Button>
            ) : null}
          </div>
        );
      })}
      {error && !form && !deciding ? <ErrorNote>{error}</ErrorNote> : null}

      {deciding ? (
        <Modal title={deciding.approve ? t("comp.approve") : t("comp.reject")} onClose={() => setDeciding(null)}>
          <div className="flex flex-col gap-3">
            <Field label={t("comp.note")} required={!deciding.approve}>
              <textarea className={cn(inputCls, "min-h-20 py-2")} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {error ? <ErrorNote>{error}</ErrorNote> : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeciding(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={pending || (!deciding.approve && !note.trim())}
                onClick={() =>
                  run(
                    () => decideCompensationAction(deciding.id, deciding.approve, note),
                    () => {
                      setDeciding(null);
                      setNote("");
                    },
                  )
                }
              >
                {deciding.approve ? t("comp.approve") : t("comp.reject")}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {form ? <RequestForm code={code} onClose={() => setForm(false)} /> : null}
    </Card>
  );
}

function RequestForm({ code, onClose }: { code: string; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [type, setType] = useState<"refund" | "voucher">("refund");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [refund, setRefund] = useState("");
  const [deposit, setDeposit] = useState("");
  const [voucherType, setVoucherType] = useState<VoucherType>("discount");
  const [value, setValue] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const num = (s: string) => Number(s.replace(/\D/g, "")) || 0;
  const total = type === "refund" ? num(refund) + num(deposit) : num(value);
  const valid = reason.trim().length >= 5 && (type === "refund" ? invoiceNo.trim() && total > 0 : validUntil);
  const moneyInput = (v: string, set: (s: string) => void, label: string) => (
    <input className={inputCls} inputMode="numeric" aria-label={label} placeholder="0" value={v ? num(v).toLocaleString("id-ID") : ""} onChange={(e) => set(e.target.value)} />
  );

  const submit = () =>
    start(async () => {
      const res = await requestCompensationAction(
        code,
        type === "refund"
          ? { type, invoiceNo, refundAmount: num(refund), depositAmount: num(deposit), reason }
          : { type, voucherType, voucherValue: num(value), validUntil, reason },
      );
      if (!res.ok) return setError(t(res.error));
      onClose();
      router.refresh();
    });

  return (
    <Modal title={t("comp.request")} sub={t("comp.sub")} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2" role="radiogroup">
          {(["refund", "voucher"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={type === k}
              onClick={() => setType(k)}
              className={cn("min-h-10 flex-1 cursor-pointer rounded-xl border text-sm font-bold", type === k ? "border-brand bg-brand text-white" : "border-line text-soft")}
            >
              {t(`comp.type.${k}`)}
            </button>
          ))}
        </div>
        {type === "refund" ? (
          <>
            <Field label={t("comp.invoice")} hint={t("comp.invoiceHint")} required>
              <input className={inputCls} value={invoiceNo} maxLength={60} onChange={(e) => setInvoiceNo(e.target.value)} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("comp.refund")}>{moneyInput(refund, setRefund, t("comp.refund"))}</Field>
              <Field label={t("comp.deposit")}>{moneyInput(deposit, setDeposit, t("comp.deposit"))}</Field>
            </div>
          </>
        ) : (
          <>
            <Field label={t("comp.vType")} required>
              <select className={inputCls} value={voucherType} onChange={(e) => setVoucherType(e.target.value as VoucherType)}>
                {VOUCHER_TYPES.map((v) => (
                  <option key={v} value={v}>
                    {t(`comp.voucher.${v}`)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("comp.vValue")}>{moneyInput(value, setValue, t("comp.vValue"))}</Field>
              <Field label={t("comp.validUntil")} required>
                <input type="date" className={inputCls} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
              </Field>
            </div>
          </>
        )}
        <Field label={type === "refund" ? t("comp.consideration") : t("comp.reason")} required>
          <textarea className={cn(inputCls, "min-h-20 py-2")} value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2 text-sm">
          <span>
            {t("comp.total")}: <strong>{rupiah(total)}</strong>
          </span>
          <span className="text-xs text-soft">
            {t("comp.approverIs")} <strong>{t(`comp.appr.${approverFor(total)}`)}</strong>
          </span>
        </div>
        <span className="text-xs text-muted">{t("comp.rule")}</span>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} disabled={pending || !valid}>
            {t("comp.send")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

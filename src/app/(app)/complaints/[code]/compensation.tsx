"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Field, Modal, Pill, cn, inputCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { VOUCHER_TYPES, rupiah, type VoucherType } from "@/lib/domain";
import { mayApprove } from "@/lib/rbac";
import { compensationApproversAction, decideCompensationAction, finishCompensationAction, requestCompensationAction } from "@/server/actions/compensation";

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
  approverName: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  handledBy: string | null;
  doneAt: string | null;
  canDecide: boolean;
  /** Set when this approver can only reject: their own request, or an amount above their level. */
  approveBlock: "comp.errSelf" | "comp.errLevel" | null;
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
        // Three steps: waiting for approval → Finance / Marketing processing → done.
        const step = c.status === "pending" || c.status === "rejected" ? 0 : c.status === "approved" ? 1 : 3;
        const steps = [t("comp.stWait"), t(c.type === "refund" ? "comp.stFin" : "comp.stMkt"), t("comp.stDone")];
        const timeline: { label: string; meta: string; tone: "ok" | "warn" | "special" | "muted" }[] = [
          { label: t("comp.tlRequested", { name: c.requester }), meta: c.time, tone: "ok" },
          c.status === "pending"
            ? { label: t("comp.tlWaiting", { name: c.approverName ?? t(`comp.appr.${c.approver}`) }), meta: "", tone: "warn" }
            : { label: t(c.status === "rejected" ? "comp.rejectedBy" : "comp.approvedBy", { name: c.decidedBy ?? "-" }) + (c.decisionNote ? ` — “${c.decisionNote}”` : ""), meta: c.decidedAt ?? "", tone: c.status === "rejected" ? "special" : "ok" },
        ];
        if (c.status === "approved") timeline.push({ label: t(c.type === "refund" ? "comp.tlFin" : "comp.tlMkt"), meta: "", tone: "warn" });
        if (c.status === "done") timeline.push({ label: t("comp.doneBy", { name: c.handledBy ?? "-" }), meta: c.doneAt ?? "", tone: "ok" });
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
            {c.status === "rejected" ? null : (
              <ol className="m-0 grid list-none grid-cols-3 gap-1.5 p-0" aria-label={t("comp.progress")}>
                {steps.map((label, i) => (
                  <li key={label} aria-current={i === step ? "step" : undefined} className="flex min-w-0 flex-col gap-1">
                    <span className={cn("block h-1.5 rounded-full", i < step || step === 3 ? "bg-brand" : i === step ? "bg-[#E5A50A]" : "bg-[#E4ECEE]")} />
                    <span className={cn("text-[11px] leading-tight max-sm:text-xs", i === step ? "font-extrabold text-ink" : i < step || step === 3 ? "font-bold text-soft" : "text-muted")}>{label}</span>
                  </li>
                ))}
              </ol>
            )}
            <ol className="m-0 flex list-none flex-col gap-1.5 border-l-2 border-line py-0.5 pl-3">
              {timeline.map((e, i) => (
                <li key={i} className="relative flex flex-col text-xs">
                  <span className={cn("absolute top-1 -left-[17px] h-2 w-2 rounded-full", e.tone === "ok" ? "bg-brand" : e.tone === "warn" ? "bg-[#E5A50A]" : e.tone === "special" ? "bg-special" : "bg-line-strong")} />
                  <span className="font-semibold text-soft">{e.label}</span>
                  {e.meta ? <span className="text-[11px] text-muted">{e.meta}</span> : null}
                </li>
              ))}
            </ol>
            {c.canDecide && c.approveBlock ? <span className="text-xs text-muted">{t(c.approveBlock)}</span> : null}
            {c.canDecide ? (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setDeciding({ id: c.id, approve: true })} disabled={pending || c.approveBlock !== null}>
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
  const [approvers, setApprovers] = useState<Awaited<ReturnType<typeof compensationApproversAction>> | null>(null);
  const [approverId, setApproverId] = useState("");
  useEffect(() => {
    let stale = false;
    compensationApproversAction(code).then((rows) => {
      if (stale) return;
      setApprovers(rows);
      setApproverId(rows.find((r) => r.suggested)?.id ?? "");
    });
    return () => {
      stale = true;
    };
  }, [code]);

  const num = (s: string) => Number(s.replace(/\D/g, "")) || 0;
  const total = type === "refund" ? num(refund) + num(deposit) : num(value);
  const eligible = approvers?.filter((a) => mayApprove(a.roleKey, total));
  // A pick that no longer covers the amount counts as not picked.
  const picked = eligible?.some((a) => a.id === approverId) ? approverId : "";
  const valid = reason.trim().length >= 5 && picked && (type === "refund" ? invoiceNo.trim() && total > 0 : validUntil);
  const moneyInput = (v: string, set: (s: string) => void, label: string) => (
    <input className={inputCls} inputMode="numeric" aria-label={label} placeholder="0" value={v ? num(v).toLocaleString("id-ID") : ""} onChange={(e) => set(e.target.value)} />
  );

  const submit = () =>
    start(async () => {
      const res = await requestCompensationAction(
        code,
        type === "refund"
          ? { type, invoiceNo, refundAmount: num(refund), depositAmount: num(deposit), reason, approverId: picked }
          : { type, voucherType, voucherValue: num(value), validUntil, reason, approverId: picked },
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
        <Field label={t("comp.approverPick")} hint={t("comp.approverHint")} required>
          <select className={inputCls} value={picked} disabled={!approvers} onChange={(e) => setApproverId(e.target.value)}>
            <option value="">{approvers ? t("common.pick") : t("common.loading")}</option>
            {eligible?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.roleName}
                {a.suggested ? ` · ${t("comp.approverOwn")}` : ""}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2 text-sm">
          <span>
            {t("comp.total")}: <strong>{rupiah(total)}</strong>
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

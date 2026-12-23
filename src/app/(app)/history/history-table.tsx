"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { Button, ErrorNote, Modal, Pill, btnCls, cn } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { rupiah } from "@/lib/domain";
import { deleteComplaintAction } from "@/server/actions/complaints";

export type HistoryItem = {
  code: string;
  createdAt: string;
  treatmentDate: string | null;
  source: string;
  patient: string;
  branch: string;
  doctor: string;
  specialist: string;
  category: string;
  /** Mild, Hard, Special Case, Unobjective or Unidentified, from the closing report. */
  classification: string;
  unit: string;
  domain: string;
  taxCategory: string;
  status: "done" | "running" | "overdue";
  score: number | null;
  trx: number | null;
  feedback: "pos" | "neg" | null;
  summary: string;
  chronology: string;
  solution: string;
  rootCause: string;
};

const STATUS_TONE = { done: "ok", running: "mild", overdue: "breach" } as const;
const CLASS_TONE: Record<string, "mild" | "hard" | "special"> = { Mild: "mild", Hard: "hard", "Special Case": "special" };
const PAGE = 50;

export function HistoryTable({ items, canEdit, canDelete }: { items: HistoryItem[]; canEdit: boolean; canDelete: boolean }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [deleting, setDeleting] = useState<HistoryItem | null>(null);
  if (!items.length) return <p className="m-0 text-sm text-muted">{t("history.empty")}</p>;
  const cols = ["thInput", "thId", "thTreatDate", "thSource", "thPatient", "thBranch", "thDoctor", "thSpec", "thType", "thClass", "thUnit", "thDomain", "thCat", "thStatus", "thScore", "thTrx", "thFeedback", ""];
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1520px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              {cols.map((c, i) => (
                <th key={i} className="px-2 py-2 font-bold whitespace-nowrap">
                  {c ? t(`history.${c}`) : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.slice(0, shown).map((r) => (
              <Fragment key={r.code}>
                <tr className="border-b border-[#EEF4F5] align-top">
                  <td className="px-2 py-2 whitespace-nowrap">{fmtDate(r.createdAt, locale)}</td>
                  <td className="px-2 py-2 font-bold whitespace-nowrap">
                    <Link href={`/complaints/${r.code}`} className="text-brand-dark hover:underline">
                      {r.code}
                    </Link>
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.treatmentDate ? fmtDate(r.treatmentDate, locale) : "—"}</td>
                  <td className="px-2 py-2">{r.source}</td>
                  <td className="px-2 py-2 font-semibold">{r.patient}</td>
                  <td className="px-2 py-2">{r.branch}</td>
                  <td className="px-2 py-2">{r.doctor || "—"}</td>
                  <td className="px-2 py-2">{r.specialist || "—"}</td>
                  <td className="px-2 py-2">{r.category}</td>
                  <td className="px-2 py-2">{r.classification ? <Pill tone={CLASS_TONE[r.classification]}>{r.classification}</Pill> : "—"}</td>
                  <td className="px-2 py-2">{r.unit || "—"}</td>
                  <td className="px-2 py-2">{r.domain || "—"}</td>
                  <td className="px-2 py-2">{r.taxCategory || "—"}</td>
                  <td className="px-2 py-2">
                    <Pill tone={STATUS_TONE[r.status]}>{t(`history.st.${r.status}`)}</Pill>
                  </td>
                  <td className="px-2 py-2 font-extrabold">{r.score ?? "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.trx ? rupiah(r.trx) : "—"}</td>
                  <td className="px-2 py-2">{r.feedback ? <Pill tone={r.feedback === "pos" ? "ok" : "breach"}>{r.feedback === "pos" ? "Positive" : "Negative"}</Pill> : "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    <button type="button" className={btnCls("ghost", "sm")} aria-expanded={open === r.code} onClick={() => setOpen(open === r.code ? null : r.code)}>
                      {open === r.code ? t("history.hideReport") : t("history.showReport")}
                    </button>
                    {canEdit && r.status === "done" ? (
                      <Link href={`/complaints/${r.code}?ubah=1`} className={cn(btnCls("outline", "sm"), "ml-2")}>
                        {t("perf.change")}
                      </Link>
                    ) : null}
                    {canDelete ? (
                      <button type="button" className={cn(btnCls("outline", "sm"), "ml-2 !text-special")} aria-label={t("history.deleteOf", { code: r.code })} onClick={() => setDeleting(r)}>
                        {t("common.delete")}
                      </button>
                    ) : null}
                  </td>
                </tr>
                {open === r.code ? (
                  <tr className="border-b border-line bg-[#F7FAFA]">
                    <td colSpan={cols.length} className="px-4 py-4">
                      <div className="grid max-w-5xl gap-4 md:grid-cols-2">
                        <Section title={t("history.rSummary")} text={r.summary} />
                        <Section title={t("history.rChronology")} text={r.chronology} />
                        <Section title={t("history.rSolution")} text={r.solution || t("history.notClosed")} />
                        <Section title={t("history.rRoot")} text={r.rootCause || "—"} />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {items.length > shown ? (
        <button type="button" className={btnCls("outline", "sm") + " self-center"} onClick={() => setShown(shown + PAGE)}>
          {t("history.more", { n: items.length - shown })}
        </button>
      ) : null}
      {deleting ? <DeleteDialog item={deleting} onClose={() => setDeleting(null)} /> : null}
    </div>
  );
}

/** Rows look alike and there is no undo, so the dialog names the case before it is deleted. */
function DeleteDialog({ item, onClose }: { item: HistoryItem; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <Modal title={t("history.deleteTitle", { code: item.code })} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-0.5 rounded-xl bg-canvas p-3 text-sm">
          <strong>{item.summary}</strong>
          <span className="text-soft">{[item.patient, item.branch].join(" · ")}</span>
        </div>
        <p className="m-0 text-sm">{t("history.deleteText")}</p>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              start(async () => {
                const res = await deleteComplaintAction(item.code);
                if (!res.ok) return setError(t(res.error));
                onClose();
                router.refresh();
              })
            }
          >
            {t("history.deleteYes")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Section({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-extrabold tracking-wide text-muted uppercase">{title}</span>
      <p className="m-0 text-[13px] whitespace-pre-wrap">{text}</p>
    </div>
  );
}

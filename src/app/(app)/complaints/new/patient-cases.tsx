"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, ErrorNote, Pill } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { canMatch, type PatientQuery } from "@/lib/patient-match";
import { patientCasesAction, type PatientCase } from "@/server/actions/complaints";

const FEW = 4;

/**
 * Warns, right under the patient, that this person already has cases: open or closed, also when they are
 * registered as another patient. Nothing is blocked; the person logging decides. Remount it (key) per patient.
 */
export function PatientCases({ query, onMerge, pending, error }: { query: PatientQuery; onMerge: (c: PatientCase) => void; pending: boolean; error: string }) {
  const { t, locale } = useI18n();
  const asked = JSON.stringify(query);
  const [found, setFound] = useState<{ asked: string; rows: PatientCase[] | null } | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [again, setAgain] = useState(0);
  const enough = canMatch(query);

  useEffect(() => {
    const q = JSON.parse(asked) as PatientQuery;
    if (!canMatch(q)) return;
    let stale = false;
    const show = (rows: PatientCase[] | null) => !stale && setFound({ asked, rows });
    const timer = setTimeout(() => patientCasesAction(q).then(show, () => show(null)), q.id ? 0 : 350);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [asked, again]);

  if (!enough || !found) return null;
  if (!found.rows)
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-warn">
        {t("log.dupErr")}
        <Button variant="outline" size="sm" onClick={() => setAgain(again + 1)}>
          {t("log.dupRetry")}
        </Button>
      </div>
    );
  if (!found.rows.length)
    return found.asked === asked ? (
      <span role="status" className="text-xs text-muted">
        {t("log.dupNone")}
      </span>
    ) : null;

  const rows = found.rows.filter((r) => !dismissed.includes(r.code));
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, FEW);
  return (
    <section role="status" aria-label={t("log.dup")} className="mt-2 flex flex-col gap-2 rounded-xl bg-warn-soft p-3">
      <h2 className="m-0 text-[15px] font-extrabold text-warn">⚠ {t("log.dup")}</h2>
      <span className="text-[13px] text-warn">{t(rows.some((r) => r.open) ? "log.dupOpen" : "log.dupClosed")}</span>
      {shown.map((r) => {
        const title = `${r.code} · ${r.branchName} · ${fmtDate(r.createdAt, locale)}`;
        return (
          <div key={r.code} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-white p-3">
            <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-0.5">
              {r.canOpen ? (
                <Link href={`/complaints/${r.code}`} target="_blank" className="text-sm font-bold text-warn underline">
                  {title}
                </Link>
              ) : (
                <span className="text-sm font-bold text-warn">{title}</span>
              )}
              <span className="text-xs text-soft">
                {r.patientName} · {t(`log.dupWhy.${r.reason}`)}
              </span>
            </div>
            <Pill tone={r.open ? "warn" : "ok"}>{r.open ? t("log.dupStOpen") : t("log.dupStClosed", { date: fmtDate(r.closedAt ?? r.createdAt, locale) })}</Pill>
            {r.canMerge ? (
              <Button size="sm" disabled={pending} onClick={() => onMerge(r)}>
                {t("log.addTo")}
              </Button>
            ) : null}
          </div>
        );
      })}
      <ErrorNote>{error}</ErrorNote>
      <div className="flex flex-wrap gap-2">
        {rows.length > shown.length ? (
          <Button variant="outline" size="sm" onClick={() => setAll(true)}>
            {t("common.showAll", { n: rows.length })}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => setDismissed([...dismissed, ...rows.map((r) => r.code)])}>
          {t("log.notSame")}
        </Button>
      </div>
    </section>
  );
}

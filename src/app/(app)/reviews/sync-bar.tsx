"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, Pill, btnCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { runReviewSync, syncErrorKey, type SyncProgress } from "@/lib/review-sync-client";
import type { SyncStatus } from "@/server/review-sync";

/** State of the Google connection; reads new reviews by itself when the last sync is a while ago. */
export function ReviewSyncBar({ status, canSync, canManage }: { status: SyncStatus; canSync: boolean; canManage: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<SyncProgress | null>(null);
  const ran = useRef(false);
  const run = async (manual: boolean) => {
    setBusy(true);
    const r = await runReviewSync(manual, (p) => {
      setDone(p);
      if (p.added || p.updated) router.refresh();
    });
    setDone(r);
    setBusy(false);
    router.refresh();
  };
  useEffect(() => {
    if (!status.stale || ran.current) return;
    ran.current = true;
    void run(false);
    // Once per visit; `run` only uses stable values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.stale]);

  const error = done ? done.error : status.last && !status.last.ok ? syncErrorKey(status.last.code) : null;
  const open = status.total - status.mapped;
  return (
    <Card className="flex flex-col gap-2 !py-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <Pill tone={error ? "special" : "ok"}>{error ? t("reviews.syncFail") : t("reviews.syncOn")}</Pill>
        <span className="text-muted" role="status">
          {busy
            ? done
              ? t("reviews.syncBusyN", { added: done.added, left: done.remaining })
              : t("reviews.syncBusy")
            : [
                status.syncedAt ? t("reviews.syncAt", { date: fmtDate(status.syncedAt, locale, true) }) : t("reviews.syncNever"),
                t("reviews.syncBranches", { n: status.mapped }),
                done?.ok ? t("reviews.syncDone", { added: done.added, updated: done.updated }) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
        {canSync ? (
          <button type="button" className={btnCls("outline", "sm") + " ml-auto"} disabled={busy} onClick={() => void run(true)}>
            {t("reviews.syncNow")}
          </button>
        ) : null}
      </div>
      {error && !busy ? (
        <p className="m-0 text-[13px] font-semibold text-special" role="alert">
          {t(error)} {canManage ? null : t("reviews.syncAskAdmin")}
        </p>
      ) : null}
      {canManage && !busy && (error || open > 0 || status.failed > 0) ? (
        <p className="m-0 text-[13px] text-soft">
          {open > 0 ? t("reviews.syncOpen", { n: open }) + " " : ""}
          {status.failed > 0 ? t("reviews.syncFailedN", { n: status.failed }) + " " : ""}
          <Link href="/master/integrations#gbp" className="font-bold text-brand-dark underline">
            {t("reviews.syncManage")}
          </Link>
        </p>
      ) : null}
    </Card>
  );
}

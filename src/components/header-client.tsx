"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useI18n } from "@/i18n/client";
import type { Locale } from "@/i18n/shared";
import { markNotificationsReadAction, setLocaleAction } from "@/server/actions/app";
import { PingSomeone } from "./ping-dialog";
import { cn } from "./ui";

export function LangToggle({ locale }: { locale: Locale }) {
  const [pending, start] = useTransition();
  const seg = (on: boolean) =>
    cn("min-h-11 cursor-pointer rounded-full px-3.5 text-[13px] font-bold sm:min-h-[38px]", on ? "bg-brand text-white" : "text-soft");
  return (
    <div role="group" aria-label="Language" className={cn("inline-flex rounded-full border border-line-strong bg-white p-[3px]", pending && "opacity-60")}>
      {(["en", "id"] as const).map((l) => (
        <button key={l} type="button" aria-pressed={locale === l} className={seg(locale === l)} onClick={() => start(() => setLocaleAction(l))}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

export type BellItem = { id: string; text: string; meta: string; href: string; unread: boolean };

export function NotificationsBell({ items }: { items: BellItem[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  /** Opens to the right when there is room (header wrapped onto a second row), else to the left. */
  const [toRight, setToRight] = useState(false);
  const [, start] = useTransition();
  const unread = items.filter((i) => i.unread).length;
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={(e) => {
          setToRight(e.currentTarget.getBoundingClientRect().left + 416 <= window.innerWidth);
          setOpen((o) => !o);
        }}
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-[#FFF1D6] px-4 text-sm font-bold text-[#4A3200]"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {t("common.notifications")}
        {unread ? (
          <>
            <span className="h-2.5 w-2.5 rounded-full bg-[#D93A22]" />
            <span className="font-semibold">{unread}</span>
          </>
        ) : null}
      </button>
      {open ? (
        <div
          className={cn(
            "absolute top-[52px] z-30 flex max-h-[70vh] w-[400px] max-w-[90vw] flex-col overflow-y-auto rounded-2xl bg-white p-2 shadow-[0_10px_30px_rgba(16,60,70,0.18)] max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto",
            toRight ? "left-0" : "right-0",
          )}
        >
          <PingSomeone onNavigate={() => setOpen(false)} />
          <div className="flex items-center justify-between px-2.5 pt-3 pb-1">
            <span className="text-[13px] font-extrabold">{t("common.newForYou")}</span>
            {unread ? (
              <button type="button" className="cursor-pointer text-xs font-semibold text-brand" onClick={() => start(() => markNotificationsReadAction())}>
                {t("common.markAllRead")}
              </button>
            ) : null}
          </div>
          {items.length === 0 ? <p className="m-0 p-3 text-sm text-muted">{t("common.noNotifications")}</p> : null}
          {items.map((n) => (
            <Link key={n.id} href={n.href} onClick={() => setOpen(false)} className="flex gap-3 rounded-xl p-3 hover:bg-chip">
              <span className={cn("mt-[5px] h-2.5 w-2.5 flex-none rounded-full", n.unread ? "bg-[#D93A22]" : "bg-line-strong")} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-sm font-semibold">{n.text}</span>
                <span className="truncate text-xs text-muted">{n.meta}</span>
              </span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

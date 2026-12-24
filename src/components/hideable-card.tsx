"use client";

import { useId, useState, type ReactNode } from "react";
import { Card, Pill, btnCls } from "@/components/ui";
import { useI18n } from "@/i18n/client";

const YEAR = 60 * 60 * 24 * 365;
/** A cookie, so the server already draws the card the way it was left. */
const remember = (cookie: string, hidden: boolean) => {
  document.cookie = `${cookie}=1; Path=/; SameSite=Lax; Max-Age=${hidden ? YEAR : 0}`;
};

/**
 * A card people can fold away; the choice is kept in this browser. The content stays mounted while
 * hidden, so what it does by itself (such as syncing) goes on.
 */
export function HideableCard({
  cookie,
  hidden: initial,
  title,
  hint,
  summary,
  warn,
  children,
}: {
  cookie: string;
  hidden: boolean;
  title: string;
  hint: string;
  /** Shown instead of the hint while hidden. */
  summary: string;
  /** Something inside needs a look; said while hidden. */
  warn?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const [hidden, setHidden] = useState(initial);
  const toggle = () => {
    remember(cookie, !hidden);
    setHidden(!hidden);
  };
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-base font-extrabold">{title}</h2>
            {hidden && warn ? <Pill tone="warn">{warn}</Pill> : null}
          </div>
          <span className="text-[13px] text-muted">{hidden ? summary : hint}</span>
        </div>
        <button type="button" className={btnCls("ghost", "sm")} aria-expanded={!hidden} aria-controls={id} aria-label={`${t(hidden ? "common.show" : "common.hide")}: ${title}`} onClick={toggle}>
          {t(hidden ? "common.show" : "common.hide")}
        </button>
      </div>
      <div id={id} hidden={hidden} className="flex flex-col gap-3">
        {children}
      </div>
    </Card>
  );
}

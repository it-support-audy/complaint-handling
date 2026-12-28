"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useOptimistic, useTransition, type ReactNode } from "react";
import { useI18n } from "@/i18n/client";
import { Card, btnCls } from "./ui";

/** Changed query parameters; undefined or "" removes one. */
type Patch = Record<string, string | undefined>;

const FilterContext = createContext<{ patch: Patch; go: (next: Patch) => void }>({ patch: {}, go: () => {} });

/**
 * What was picked shows at once and is what the next click builds on: until the page has been loaded
 * the props and the address still hold the old choice, and a quick second click would undo the first.
 */
export function useFilterNav() {
  const { patch, go } = useContext(FilterContext);
  return {
    patch,
    go,
    /** The value to show: the one just picked, else the page's. */
    pick: (key: string, current: string) => (key in patch ? (patch[key] ?? "") : current),
  };
}

/** The filter bar on top of every report page: the filters, a reset link, and buttons such as Export on the right. */
export function FilterBar({ hint, resetHref, actions, children }: { hint?: string; resetHref?: string; actions?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [patch, setPatch] = useOptimistic<Patch>({});
  const go = (next: Patch) => {
    const all = { ...patch, ...next };
    const p = new URLSearchParams(sp.toString());
    // A longer list ("show more") starts from its first page again.
    p.delete("page");
    for (const [k, v] of Object.entries(all)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    startTransition(() => {
      setPatch(all);
      router.push(`${path}?${p.toString()}`);
    });
  };
  return (
    <FilterContext value={{ patch, go }}>
      <Card className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {children}
          {resetHref ? (
            <Link href={resetHref} className={btnCls("ghost", "sm")}>
              {t("history.reset")}
            </Link>
          ) : null}
          <span role="status" className="text-[13px] text-muted">
            {pending ? t("common.loading") : null}
          </span>
          {actions ? <span className="ml-auto flex flex-wrap gap-2">{actions}</span> : null}
        </div>
        {hint ? <span className="text-xs text-muted">{hint}</span> : null}
      </Card>
    </FilterContext>
  );
}

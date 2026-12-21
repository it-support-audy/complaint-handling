"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "./ui";

/**
 * Rangka navigasi responsif: sidebar tetap di kiri pada layar lebar (lg+), dan
 * drawer kiri di HP/tablet — supaya menu utama selalu di sisi, bukan di atas.
 */
export function NavShell({
  brand,
  links,
  footer,
  menuLabel,
  closeLabel,
}: {
  brand: ReactNode;
  links: ReactNode;
  footer: ReactNode;
  menuLabel: string;
  closeLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // Close the drawer when the route changes (React's "adjust state during render" pattern —
  // avoids an extra setState inside an effect).
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (open) setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      {/* Bar atas HP/tablet: hanya tombol menu + brand. Menu lengkap ada di drawer sisi kiri. */}
      <header className="sticky top-0 z-30 flex h-14 flex-none items-center gap-2 border-b border-line bg-white px-2 lg:hidden">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="app-nav"
          aria-label={menuLabel}
          onClick={() => setOpen((o) => !o)}
          className="flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-xl text-soft hover:bg-chip"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <span className="flex min-w-0 items-center gap-2.5">{brand}</span>
      </header>

      {open ? (
        <div
          className="fixed inset-0 z-40 bg-[rgba(16,40,50,0.45)] lg:hidden"
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />
      ) : null}

      <nav
        id="app-nav"
        aria-label="Main"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[84vw] flex-col gap-1 overflow-y-auto border-r border-line bg-white px-3.5 pt-4 pb-5 transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none",
          "lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:w-[236px] lg:max-w-none lg:translate-x-0 lg:visible lg:overflow-y-auto lg:pt-6 [scrollbar-width:thin] lg:transition-none",
          open ? "visible translate-x-0" : "invisible -translate-x-full",
        )}
      >
        <div className="flex flex-none items-center gap-2.5 px-2.5 pb-4 lg:pb-6">
          <span className="flex min-w-0 items-center gap-2.5">{brand}</span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={closeLabel}
            className="ml-auto flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-xl text-soft hover:bg-chip lg:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {links}
        {footer}
      </nav>
    </>
  );
}

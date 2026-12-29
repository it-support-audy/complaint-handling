"use client";

import { useEffect } from "react";
import { idleStep } from "@/lib/idle";
import { idleLogoutAction } from "@/server/actions/app";

const SIGNS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/** The newest time any tab wrote. Falls back to this tab's own when storage is blocked. */
function latest(key: string, own: number): number {
  try {
    return Math.max(own, Number(localStorage.getItem(key)) || 0);
  } catch {
    return own;
  }
}

function share(key: string, time: number) {
  try {
    localStorage.setItem(key, String(time));
  } catch {
    // Storage is blocked: this tab then only knows about itself.
  }
}

/** Signs out after three hours without activity in any tab, and keeps the session alive until then. */
export function IdleLogout() {
  useEffect(() => {
    // Opening a page is a sign of the user too; an expired session would not have got this far.
    let seen = Date.now();
    let renewed = 0;
    let leaving = false;
    share("seenAt", seen);

    const check = () => {
      if (leaving) return;
      const now = Date.now();
      seen = latest("seenAt", seen);
      renewed = latest("renewedAt", renewed);
      const step = idleStep(now, seen, renewed);
      if (step === "leave") {
        leaving = true;
        // Fails when offline; the next check tries again.
        void idleLogoutAction().catch(() => (leaving = false));
      } else if (step === "renew") {
        renewed = now;
        share("renewedAt", now);
        const failed = () => {
          renewed = 0;
          share("renewedAt", 0);
        };
        // Auth.js answers this with a new cookie. No other request renews it.
        void fetch("/api/auth/session", { cache: "no-store" }).then((r) => (r.ok ? undefined : failed()), failed);
      }
    };
    const active = () => {
      if (Date.now() - seen < 5_000) return;
      // First: whoever comes back after the limit has to sign in again, moving the mouse is too late.
      check();
      if (leaving) return;
      seen = Date.now();
      share("seenAt", seen);
    };
    const shown = () => {
      if (document.visibilityState === "visible") active();
    };

    check();
    const timer = setInterval(check, 30_000);
    for (const s of SIGNS) window.addEventListener(s, active, { passive: true, capture: true });
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearInterval(timer);
      for (const s of SIGNS) window.removeEventListener(s, active, { capture: true });
      document.removeEventListener("visibilitychange", shown);
    };
  }, []);
  return null;
}

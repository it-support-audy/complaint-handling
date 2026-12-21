import type { ComponentProps, ReactNode } from "react";
import { avatarColors, initials, type Priority, type Severity, type SlaState } from "@/lib/domain";

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

const BTN = {
  primary: "bg-brand text-white hover:bg-brand-dark",
  outline: "border border-line-strong bg-white text-ink hover:bg-chip",
  ghost: "bg-chip text-soft hover:bg-line",
  danger: "bg-special text-white hover:opacity-90",
};

export function btnCls(variant: keyof typeof BTN = "primary", size: "md" | "sm" = "md") {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-full font-bold whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
    size === "md" ? "min-h-11 px-5 text-sm" : "min-h-11 px-3.5 text-[13px] sm:min-h-9",
    BTN[variant],
  );
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof BTN; size?: "md" | "sm" }) {
  return <button type="button" {...props} className={cn(btnCls(variant, size), className)} />;
}

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section {...props} className={cn("rounded-[18px] bg-white p-5 shadow-[0_1px_3px_rgba(16,60,70,0.06)]", className)} />;
}

export const inputCls =
  "h-11 w-full rounded-[10px] border border-line-strong bg-white px-3 text-base text-ink placeholder:text-muted disabled:border-dashed disabled:bg-chip disabled:text-muted sm:text-sm";

export function Field({
  label,
  hint,
  required,
  error,
  children,
  className,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  /** Marks the field red with this message (e.g. a required field left empty). */
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5 text-xs font-bold text-soft", error && "field-invalid", className)}>
      <span>
        {label}
        {required ? " *" : ""}
      </span>
      {children}
      {error ? <FieldError>{error}</FieldError> : null}
      {hint ? <span className="text-xs font-normal text-muted">{hint}</span> : null}
    </label>
  );
}

const TONES = {
  mild: "bg-mild-soft text-mild",
  hard: "bg-hard-soft text-hard",
  special: "bg-special-soft text-special",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  breach: "bg-special text-white",
  neutral: "bg-chip text-soft",
  brand: "bg-brand-soft text-brand-dark",
  purple: "bg-[#ECE6FB] text-[#5B3FA0]",
};
export type Tone = keyof typeof TONES;

export function Pill({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return <span className={cn("inline-block rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

export function SeverityPill({ severity, label }: { severity: Severity; label: string }) {
  return <Pill tone={severity}>{label}</Pill>;
}

export const PRIORITY_TONE: Record<Priority, Tone> = { critical: "special", high: "hard", medium: "mild", low: "neutral" };
export const SLA_TONE: Record<SlaState, Tone> = { breach: "breach", warn: "warn", ok: "ok", done: "ok" };
export const SEVERITY_DOT: Record<Severity, string> = { mild: "#2F86C1", hard: "#D9822B", special: "#A63A22" };

export function Avatar({ name, size = 32, className }: { name: string; size?: number; className?: string }) {
  const [bg, fg] = avatarColors(name);
  return (
    <span
      title={name}
      className={cn("inline-flex flex-none items-center justify-center rounded-full font-bold", className)}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: size > 30 ? 13 : 12 }}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ names, max = 3 }: { names: string[]; max?: number }) {
  return (
    <span className="inline-flex items-center">
      {names.slice(0, max).map((n, i) => (
        <Avatar key={n + i} name={n} size={24} className={cn("border-2 border-white", i > 0 && "-ml-1.5")} />
      ))}
      {names.length > max ? <span className="ml-1 text-[11px] max-sm:text-xs font-bold text-muted">+{names.length - max}</span> : null}
    </span>
  );
}

/**
 * Page title with `tools` (Pings, language) in the top-right corner, at the same spot on every page.
 * Filters and exports go in `children`, on their own row below, so they never move the tools.
 */
export function PageHeader({ title, sub, tools, children }: { title: string; sub?: string; tools: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="m-0 text-[28px] leading-tight font-extrabold max-sm:text-[22px]">{title}</h1>
          {sub ? <span className="text-[15px] text-muted">{sub}</span> : null}
        </div>
        <HeaderToolsRow>{tools}</HeaderToolsRow>
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2.5">{children}</div> : null}
    </div>
  );
}

export function HeaderToolsRow({ children }: { children: ReactNode }) {
  return <div className="ml-auto flex flex-wrap sm:shrink-0 items-center justify-end gap-2.5">{children}</div>;
}

/**
 * A number with its label. `note` is a small line inside the card; `delta` is a change against an
 * earlier period, shown as a pill (▲ / ▼) inside the card. `goodWhen` says which direction is good.
 */
export function Kpi({
  value,
  label,
  tone,
  note,
  delta,
  deltaText,
  goodWhen = "up",
}: {
  value: ReactNode;
  label: string;
  tone?: "danger" | "warn";
  note?: ReactNode;
  delta?: number | null;
  deltaText?: string;
  goodWhen?: "up" | "down";
}) {
  const good = delta === null || delta === undefined || delta === 0 ? null : (delta > 0) === (goodWhen === "up");
  return (
    <Card className="flex flex-col gap-1 !p-4">
      <span className={cn("text-[28px] leading-none font-extrabold", tone === "danger" && "text-special", tone === "warn" && "text-warn")}>{value}</span>
      <span className="text-[13px] text-muted">{label}</span>
      {delta !== null && delta !== undefined ? (
        <span className={cn("mt-1 self-start rounded-full px-2 py-0.5 text-xs font-bold", good === null ? "bg-chip text-soft" : good ? "bg-ok-soft text-ok" : "bg-special-soft text-special")}>
          {delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} {Math.abs(Math.round(delta))}% {deltaText}
        </span>
      ) : null}
      {note ? <span className="text-xs text-muted">{note}</span> : null}
    </Card>
  );
}

export function Modal({ title, sub, onClose, children, wide }: { title: string; sub?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-[rgba(16,40,50,0.45)] p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={title}>
      <div className={cn("w-full rounded-[20px] bg-white p-6 shadow-xl", wide ? "max-w-[920px]" : "max-w-[560px]")}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-xl font-extrabold">{title}</h2>
            {sub ? <span className="text-[13px] text-muted">{sub}</span> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-chip text-lg text-soft">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Message under a field marked with `field-invalid`. */
export function FieldError({ children }: { children: ReactNode }) {
  return <span className="text-xs font-bold text-[#c62828]">{children}</span>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="m-0 rounded-xl bg-special-soft px-3 py-2 text-[13px] font-semibold text-special">{children}</p>;
}

/** Shown when the menu is open to the role but none of its cards are. */
export function NoCards({ text }: { text: string }) {
  return (
    <Card>
      <p className="m-0 text-sm text-muted">{text}</p>
    </Card>
  );
}

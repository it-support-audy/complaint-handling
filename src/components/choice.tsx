"use client";

import { cn } from "./ui";

/** A row of pill buttons where exactly one is chosen. */
export function Choice<V extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: V;
  options: readonly { value: V; label: string; desc?: string }[];
  onChange: (v: V) => void;
  label: string;
  disabled?: boolean;
}) {
  if (options.some((o) => o.desc)) {
    // With descriptions: cards, so the difference between the options is visible at once.
    return (
      <div role="radiogroup" aria-label={label} className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex cursor-pointer flex-col gap-1 rounded-2xl border-2 px-3.5 py-2.5 text-left disabled:cursor-not-allowed",
              value === o.value ? "border-brand bg-brand-soft" : "border-line-strong bg-white hover:bg-chip",
            )}
          >
            <span className={cn("text-[13px] font-extrabold", value === o.value ? "text-brand-dark" : "text-ink")}>
              {value === o.value ? "● " : "○ "}
              {o.label}
            </span>
            {o.desc ? <span className="text-xs leading-snug text-soft">{o.desc}</span> : null}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-10 cursor-pointer rounded-full px-4 text-[13px] font-bold disabled:cursor-not-allowed",
            value === o.value ? "bg-brand text-white" : "border border-line-strong bg-white text-soft hover:bg-chip",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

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
  options: readonly { value: V; label: string }[];
  onChange: (v: V) => void;
  label: string;
  disabled?: boolean;
}) {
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

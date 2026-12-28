"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/client";
import { cn, inputCls } from "./ui";

export type Option = { value: string; label: string; hint?: string };

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function useOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [ref, onOutside]);
}

/** A select you can type into: the list is filtered as you type; arrow keys and Enter pick. */
export function SearchSelect({
  value,
  options,
  onChange,
  placeholder,
  label,
  className,
  allowEmpty,
  emptyLabel,
  allowCustom,
}: {
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  placeholder?: string;
  label: string;
  className?: string;
  /** Adds a first option with value "" (e.g. "All branches"). */
  allowEmpty?: boolean;
  emptyLabel?: string;
  /** Lets the typed text be used when it is not in the list (value = the text). */
  allowCustom?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const all: Option[] = useMemo(() => (allowEmpty ? [{ value: "", label: emptyLabel ?? t("common.all") }, ...options] : options), [allowEmpty, emptyLabel, options, t]);
  const filtered = q.trim() ? all.filter((o) => norm(o.label).includes(norm(q.trim())) || (o.hint && norm(o.hint).includes(norm(q.trim())))) : all;
  const custom: Option[] = allowCustom && q.trim() && !all.some((o) => norm(o.label) === norm(q.trim())) ? [{ value: q.trim().slice(0, 120), label: t("common.useTyped", { text: q.trim().slice(0, 120) }) }] : [];
  const shown: Option[] = [...filtered, ...custom];
  const current = all.find((o) => o.value === value) ?? (allowCustom && value ? { value, label: value } : undefined);
  useOutside(box, () => {
    setOpen(false);
    setQ("");
  });
  const pick = (o: Option) => {
    onChange(o.value);
    setOpen(false);
    setQ("");
  };

  return (
    <div ref={box} className={cn("relative", className)}>
      <input
        className={cn(inputCls, "pr-9")}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-label={label}
        value={open ? q : (current?.label ?? "")}
        placeholder={open ? (current?.label ?? placeholder) : (placeholder ?? t("common.pick"))}
        onFocus={() => {
          setOpen(true);
          setHi(0);
        }}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setHi((h) => Math.min(h + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter" && open && shown[hi]) {
            e.preventDefault();
            pick(shown[hi]);
          } else if (e.key === "Escape") {
            setOpen(false);
            setQ("");
          }
        }}
      />
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted" aria-hidden="true">
        ▾
      </span>
      {open ? (
        <div id={`${id}-list`} role="listbox" className="absolute inset-x-0 top-[calc(100%+4px)] z-30 flex max-h-72 min-w-[200px] flex-col overflow-y-auto rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]">
          {shown.length === 0 ? <span className="p-2.5 text-[13px] text-muted">{t("common.noMatch")}</span> : null}
          {shown.map((o, i) => (
            <button
              key={o.value || "_all"}
              type="button"
              role="option"
              aria-selected={o.value === value}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(o)}
              className={cn("flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm", i === hi ? "bg-chip" : "", o.value === value && "font-bold text-brand-dark")}
            >
              <span>{o.label}</span>
              {o.hint ? <span className="text-xs text-muted">{o.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Multi-select with search and "select all". An empty selection means "all".
 * The trigger looks like a SearchSelect, which it stands next to in filter bars.
 */
export function MultiSelect({
  values,
  options,
  onChange,
  label,
  allLabel,
  searchable = true,
  className,
  unitPlural,
}: {
  values: string[];
  options: Option[];
  onChange: (v: string[]) => void;
  label: string;
  allLabel: string;
  searchable?: boolean;
  className?: string;
  /** e.g. "cabang" → "3 cabang" when several are chosen. */
  unitPlural?: string;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  useOutside(box, () => setOpen(false));
  const shown = q.trim() ? options.filter((o) => norm(o.label).includes(norm(q.trim()))) : options;
  const allOn = values.length === 0 || values.length === options.length;
  const set = new Set(values);
  const text = allOn ? allLabel : values.length === 1 ? (options.find((o) => o.value === values[0])?.label ?? allLabel) : `${values.length} ${unitPlural ?? t("common.selected")}`;
  const toggle = (v: string) => {
    const base = allOn ? [] : values;
    const next = base.includes(v) ? base.filter((x) => x !== v) : [...base, v];
    // Keep the options' order, and treat "everything ticked" as "all".
    const ordered = options.map((o) => o.value).filter((x) => next.includes(x));
    onChange(ordered.length === options.length ? [] : ordered);
  };

  return (
    <div ref={box} className={cn("relative", className)}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-line-strong bg-white px-3 text-base text-ink hover:bg-chip sm:text-sm"
      >
        <span className="truncate">{text}</span>
        <span className="text-muted" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="absolute top-[calc(100%+4px)] left-0 z-30 flex max-h-80 w-max min-w-full max-w-[320px] flex-col rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,60,70,0.18)]">
          {searchable ? <input autoFocus className={cn(inputCls, "!h-9 mb-1 text-[13px]")} placeholder={t("common.search")} aria-label={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} /> : null}
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13px] font-bold hover:bg-chip">
            <input type="checkbox" className="h-4 w-4 accent-[#0B7F70]" checked={allOn} onChange={() => onChange([])} />
            {t("common.selectAll")}
          </label>
          <span className="my-0.5 h-px bg-line" />
          <div className="flex flex-col overflow-y-auto">
            {shown.length === 0 ? <span className="p-2 text-[13px] text-muted">{t("common.noMatch")}</span> : null}
            {shown.map((o) => (
              <label key={o.value} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13px] hover:bg-chip">
                <input type="checkbox" className="h-4 w-4 accent-[#0B7F70]" checked={!allOn && set.has(o.value)} onChange={() => toggle(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

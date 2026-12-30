"use client";

import React from "react";
import { useEvent } from "./hooks";

/** A native select that reads as a word in a sentence. The real control lies
    on top of the words, so it works the same in every browser. */
export function WordSelect({
  label,
  value,
  onChange,
  options,
  changed = false,
  disabled,
  children,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly (readonly [string, string])[];
  changed?: boolean;
  disabled?: boolean;
  /** What to show in place of the chosen option's own words. */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={`word ${className}`} data-changed={changed || undefined}>
      <span aria-hidden="true">{children ?? options.find(([v]) => v === value)?.[1] ?? value}</span>
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Views and statuses as words with counts. */
export function Views<T extends string>({
  label,
  value,
  onChange,
  items,
  brief = [],
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  items: [T, string, number][];
  /** On a phone these show their count only when chosen. */
  brief?: T[];
}) {
  return (
    <div className="views" role="group" aria-label={label}>
      {items.map(([key, text, count]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          {text}{" "}
          <span className={value !== key && brief.includes(key) ? "lg" : undefined}>{count.toLocaleString("en-US")}</span>
        </button>
      ))}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder: string;
}) {
  return (
    <input
      type="search"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        if (value) onChange("");
        else e.currentTarget.blur();
      }}
    />
  );
}

/** Opens a native dialog on mount. The browser keeps focus inside it and gives
    it back on closing. */
export function Dialog({
  className,
  label,
  onClose,
  children,
}: {
  className: string;
  label: string;
  /** Asked to close by Escape or a click outside. */
  onClose: () => void;
  children: React.ReactNode;
}) {
  const close = useEvent(onClose);
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!el.open) el.showModal();
    el.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      el.close();
      opener?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      {children}
    </dialog>
  );
}

/** Where the listings come from. coawp's licence (CC BY 4.0) requires this. */
export function Credit() {
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  );
  return (
    <p className="credit">
      Jobs come from company job boards, {link("https://github.com/SimplifyJobs", "Simplify")},{" "}
      {link("https://jobright.ai", "Jobright")} and {link("https://coawp.com", "coawp")}, whose list is used under{" "}
      {link("https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0")} and has been filtered and merged with the
      others.
    </p>
  );
}

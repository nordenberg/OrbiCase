"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { statusKey } from "@orbicase/shared";

// Shared building blocks for the look of every page (decision 2026-12-21): white cards on a
// grey background, each part with its own heading bar, and status as a coloured label.
// Change a shade here and it changes everywhere.

type CardProps = Omit<HTMLAttributes<HTMLElement>, "title"> & {
  /** Heading in the card's bar; without it the card has no bar. */
  title?: ReactNode;
  /** Shown after the title, e.g. a count. */
  meta?: ReactNode;
  /** Buttons and small controls on the right of the bar. */
  actions?: ReactNode;
  /** Padding of the body; "none" for lists that run edge to edge. */
  padding?: "normal" | "none";
};

export function Card({ title, meta, actions, padding = "normal", className = "", children, ...rest }: CardProps) {
  return (
    <section {...rest} className={`overflow-hidden rounded-lg border border-zinc-300 bg-white shadow-sm ${className}`}>
      {(title || actions) && (
        <header className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-zinc-300 bg-zinc-100 px-4 py-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-700">
            {title}
            {meta != null && meta !== "" && <span className="ml-1.5 font-normal normal-case tracking-normal text-zinc-500">{meta}</span>}
          </h2>
          {actions && <div className="flex items-center gap-3 text-xs">{actions}</div>}
        </header>
      )}
      <div className={padding === "none" ? "" : "p-4"}>{children}</div>
    </section>
  );
}

const STATUS_STYLE: Record<string, string> = {
  open: "bg-blue-50 text-blue-700 ring-blue-200",
  waiting: "bg-amber-50 text-amber-800 ring-amber-200",
  resolved: "bg-green-50 text-green-700 ring-green-200",
  closed: "bg-zinc-100 text-zinc-600 ring-zinc-200",
};

/** Status as a coloured label: open blue, waiting yellow, resolved green, closed grey. */
export function StatusBadge({ status, kind = "case" }: { status: string; kind?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLE[status] ?? STATUS_STYLE.open}`}>
      {t(statusKey(status, kind))}
    </span>
  );
}

/** Small secondary button for card bars. */
export function BarButton({ children, ...rest }: HTMLAttributes<HTMLButtonElement> & { disabled?: boolean; type?: "button" | "submit" }) {
  return (
    <button
      type="button"
      {...rest}
      className="rounded-md border border-zinc-300 bg-white px-2 py-0.5 text-xs text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

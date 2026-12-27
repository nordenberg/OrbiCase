"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { statusKey, todayIso } from "@orbicase/shared";
import { useFormat } from "@/lib/i18n";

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
  /** Extra classes for the body, e.g. a grey inside for the thread. */
  bodyClassName?: string;
};

export function Card({ title, meta, actions, padding = "normal", bodyClassName = "", className = "", children, ...rest }: CardProps) {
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
      <div className={`${padding === "none" ? "" : "p-4"} ${bodyClassName}`}>{children}</div>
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
export function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLE[status] ?? STATUS_STYLE.open}`}>
      {t(statusKey(status))}
    </span>
  );
}

/**
 * A person's photo, or their initial on a calm colour when they have none (3.I). Small in lists and
 * forms; "lg" in the profile where the photo is chosen; "xl" in the person card, to recognize someone.
 */
const AVATAR_SIZE = { sm: "h-7 w-7 text-sm", lg: "h-14 w-14 text-xl", xl: "h-28 w-28 text-4xl" };
export function Avatar({ name, muted = false, src, size = "sm" }: { name: string; muted?: boolean; src?: string; size?: keyof typeof AVATAR_SIZE }) {
  const box = AVATAR_SIZE[size];
  // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link; next/image would proxy it
  if (src) return <img src={src} alt="" aria-hidden className={`${box} shrink-0 rounded-full object-cover`} />;
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  // A stable colour per name, from a small calm palette.
  const palette = ["bg-sky-600", "bg-emerald-600", "bg-violet-600", "bg-rose-600", "bg-amber-600", "bg-teal-600", "bg-indigo-600"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={`inline-flex ${box} shrink-0 items-center justify-center rounded-full font-semibold text-white ${
        muted ? "bg-zinc-400" : palette[h % palette.length]
      }`}
    >
      {initial}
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

/**
 * The one page width (header and every page), so the logo, the content and the header's
 * right-hand links line up. Change the width here only.
 */
export const PAGE = "mx-auto w-full max-w-6xl px-4";

/**
 * A deadline (YYYY-MM-DD): red when passed, amber today, otherwise grey – colour means something.
 * Used in the inbox and the subcase list.
 */
export function DueDate({ date, className = "" }: { date: string | null; className?: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  if (!date) return <span className={className} />;
  const today = todayIso();
  const tone = date < today ? "font-medium text-red-700" : date === today ? "font-medium text-amber-700" : "text-zinc-600";
  const title = date < today ? t("inbox.overdue") : date === today ? t("inbox.dueToday") : undefined;
  return <span className={`${className} ${tone}`} title={title}>{format.date(date)}</span>;
}

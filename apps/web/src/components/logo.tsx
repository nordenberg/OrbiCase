/**
 * The logo (decision 2026-12-21): an orbit mark – a ring with a dot in orbit – and the name,
 * "Orbi" bold and "Case" light. Monochrome on purpose: colour in the app means something.
 * The name is still an open question (5): change it here, and in app/icon.svg and the page title.
 */
export function LogoMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <circle cx="16" cy="16" r="10.5" fill="none" stroke="currentColor" strokeWidth="3" />
      {/* The gap around the dot cuts the ring, so the dot reads as orbiting. */}
      <circle cx="24.5" cy="7.5" r="5.5" className="fill-[var(--logo-bg)]" />
      <circle cx="24.5" cy="7.5" r="3.25" fill="currentColor" />
    </svg>
  );
}

export function Logo({ tone = "dark" }: { tone?: "dark" | "light" }) {
  const onDark = tone === "dark";
  return (
    <span
      className={`inline-flex items-center gap-2.5 text-2xl leading-none tracking-tight ${onDark ? "text-white" : "text-zinc-900"}`}
      style={{ ["--logo-bg" as string]: onDark ? "var(--color-zinc-900)" : "var(--color-zinc-200)" }}
    >
      <LogoMark />
      <span>
        <span className="font-bold">Orbi</span>
        <span className={`font-light ${onDark ? "text-zinc-300" : "text-zinc-600"}`}>Case</span>
      </span>
    </span>
  );
}

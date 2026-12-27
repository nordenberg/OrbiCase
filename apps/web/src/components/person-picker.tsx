"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui";
import { usePersonCards, usePhotoUrls, type PersonCard, type PersonRelation } from "@/lib/queries";

/** Someone who may be picked; the name is a fallback until the person card has loaded. */
export type PickCandidate = { user_id: string; name?: string | null };

type Row = { id: string; name: string; card: PersonCard | undefined };

const RANK: Record<PersonRelation, number> = { member: 0, lent: 1, external: 2 };

/**
 * The people behind a list of ids, as the picker shows them (3.I, 0049): name, photo, own company
 * and how they belong to the organization – members first, then lent, then external; by name.
 */
function usePeopleRows(org: string | null | undefined, candidates: PickCandidate[], me: string | null | undefined) {
  const { t } = useTranslation();
  const cards = usePersonCards(org, candidates.map((c) => c.user_id)).data ?? {};
  const urls = usePhotoUrls(Object.values(cards).map((c) => c.avatar_path)).data ?? {};
  // A few hundred people at most: sorting on every render is cheap.
  const rows: Row[] = candidates.map((c) => {
    const card = cards[c.user_id];
    const name = c.user_id === me ? t("common.you") : (card?.display_name ?? c.name ?? t("common.unknown"));
    return { id: c.user_id, name, card };
  }).sort((a, b) => RANK[a.card?.relation ?? "member"] - RANK[b.card?.relation ?? "member"] || a.name.localeCompare(b.name));
  const photo = (r: Row) => (r.card?.avatar_path ? urls[r.card.avatar_path] : undefined);
  return { rows, photo };
}

/** Name, own company and – when it matters – the relation to the organization. */
function PersonLine({ row, photo }: { row: Row; photo: string | undefined }) {
  const { t } = useTranslation();
  const rel = row.card?.relation;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={row.name} src={photo} />
      <span className="min-w-0 truncate">
        {row.name}
        {row.card?.own_org_name && <span className="text-zinc-500"> · {row.card.own_org_name}</span>}
      </span>
      {rel === "lent" && <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 text-[11px] text-zinc-600">{t("person.lent")}</span>}
      {rel === "external" && <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[11px] text-amber-800">{t("person.external")}</span>}
    </span>
  );
}

/**
 * Pick one person (3.I): a button showing the chosen one, opening a searchable list with photo,
 * own company and relation to the organization. Replaces the plain dropdowns, which cannot show
 * pictures. emptyLabel adds a "nobody" choice; outsideLabel names a current value that is not
 * among the candidates.
 */
export function PersonPicker({ value, onChange, candidates, org, me, emptyLabel, outsideLabel, label, className = "" }: {
  value: string; onChange: (id: string) => void; candidates: PickCandidate[]; org: string | null | undefined;
  me?: string | null; emptyLabel?: string; outsideLabel?: string; label: string; className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const { rows, photo } = usePeopleRows(org, candidates, me);
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => `${r.name} ${r.card?.own_org_name ?? ""}`.toLowerCase().includes(q)) : rows;
  const choices: (Row | null)[] = emptyLabel && !q ? [null, ...shown] : shown;
  const chosen = rows.find((r) => r.id === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // The list is placed on the window (cards clip what sticks out); scrolling or resizing closes it.
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);
  const toggle = () => {
    const r = button.current?.getBoundingClientRect();
    if (r) setAt({ top: r.bottom + 4, left: Math.min(r.left, window.innerWidth - Math.max(r.width, 256) - 8), width: Math.max(r.width, 256) });
    setOpen(!open);
    setActive(0);
  };

  const pick = (r: Row | null) => { onChange(r?.id ?? ""); setOpen(false); setQuery(""); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, choices.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (choices[active] !== undefined) pick(choices[active]); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };

  return (
    // Clicks stay here: inside a <label>, the browser would pass them on to the button and reopen the list.
    <div ref={box} className={`relative ${className}`} onClick={(e) => e.stopPropagation()}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        onClick={toggle}
        className="flex w-full min-w-0 items-center justify-between gap-2 rounded-md border border-zinc-200 bg-white px-2 py-1 text-left text-sm">
        {chosen ? <PersonLine row={chosen} photo={photo(chosen)} />
          : <span className="truncate text-zinc-500">{value ? (outsideLabel ?? t("common.unknown")) : (emptyLabel ?? `${label}…`)}</span>}
        <span aria-hidden className="text-xs text-zinc-400">▾</span>
      </button>
      {open && at && (
        <div style={{ top: at.top, left: at.left, width: at.width }} className="fixed z-50 rounded-md border border-zinc-300 bg-white shadow-lg">
          <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }} onKeyDown={onKey}
            placeholder={t("person.search")} aria-label={t("person.search")}
            className="w-full border-b border-zinc-200 px-2 py-1.5 text-sm outline-none" />
          <ul role="listbox" aria-label={label} className="max-h-72 overflow-y-auto py-1 text-sm">
            {choices.map((r, i) => (
              <li key={r?.id ?? "none"} role="option" aria-selected={(r?.id ?? "") === value}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(r); }}
                className={`cursor-pointer px-2 py-1 ${i === active ? "bg-sky-50" : ""} ${(r?.id ?? "") === value ? "font-medium" : ""}`}>
                {r ? <PersonLine row={r} photo={photo(r)} /> : <span className="text-zinc-500">{emptyLabel}</span>}
              </li>
            ))}
            {choices.length === 0 && <li className="px-2 py-1 text-zinc-500">{t("person.noMatch")}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Pick several people (new project's members): the same lines with a checkbox each. */
export function PersonChecklist({ selected, onToggle, candidates, org, me }: {
  selected: Set<string>; onToggle: (id: string) => void; candidates: PickCandidate[]; org: string | null | undefined; me?: string | null;
}) {
  const { rows, photo } = usePeopleRows(org, candidates, me);
  return (
    <ul className="grid gap-1 sm:grid-cols-2">
      {rows.map((r) => (
        <li key={r.id}>
          <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-zinc-50">
            <input type="checkbox" checked={selected.has(r.id)} onChange={() => onToggle(r.id)} />
            <PersonLine row={r} photo={photo(r)} />
          </label>
        </li>
      ))}
    </ul>
  );
}

/** The relation badge alone, for lists that show people already (the case's people). */
export function RelationBadge({ relation }: { relation: PersonRelation | null | undefined }) {
  const { t } = useTranslation();
  if (relation === "lent") return <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 text-[11px] text-zinc-600">{t("person.lent")}</span>;
  if (relation === "external") return <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[11px] text-amber-800">{t("person.external")}</span>;
  return null;
}

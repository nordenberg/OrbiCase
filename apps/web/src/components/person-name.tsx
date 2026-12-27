"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Avatar } from "@/components/ui";
import { usePersonCard, usePhotoUrls } from "@/lib/queries";

/**
 * A person's name (or photo) that opens their card on click: photo, name, e-mail address and
 * company (0060). org = the organization the name is shown in, so the address tied to it is shown.
 */
export function PersonName({ id, org, children, className = "" }: { id: string | null | undefined; org?: string | null; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!id) return <span className={className}>{children}</span>;
  return (
    <>
      <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
        className={`cursor-pointer text-left hover:underline ${className}`}>
        {children}
      </button>
      {open && createPortal(<PersonDialog id={id} org={org ?? null} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function PersonDialog({ id, org, onClose }: { id: string; org: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const card = usePersonCard(id, org);
  const p = card.data;
  const url = usePhotoUrls([p?.avatar_path]).data?.[p?.avatar_path ?? ""];
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    // The native dialog: Escape closes it, focus stays inside; a click on the backdrop closes it too.
    // Events still bubble through React to the name’s parents, so they stop here.
    <dialog ref={ref} onClose={onClose} onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) onClose(); }}
      className="m-auto w-80 rounded-xl bg-white p-0 shadow-xl backdrop:bg-black/30">
      <div className="p-5" onClick={(e) => e.stopPropagation()}>
        {card.isPending && <p className="text-sm text-zinc-500">{t("common.loading")}</p>}
        {card.isSuccess && !p && <p className="text-sm text-zinc-500">{t("personCard.hidden")}</p>}
        {p && (
          <div className="flex flex-col items-center gap-2 text-center">
            <Avatar name={p.display_name} src={url} size="xl" />
            <p className="text-base font-semibold text-zinc-900">{p.display_name}</p>
            {p.own_org_name && <p className="text-sm text-zinc-600">{p.own_org_name}</p>}
            <a href={`mailto:${p.email}`} className="break-all text-sm text-blue-700 hover:underline">{p.email}</a>
          </div>
        )}
        <div className="mt-4 text-center">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1 text-sm text-zinc-600 hover:bg-zinc-100">{t("personCard.close")}</button>
        </div>
      </div>
    </dialog>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useErrorText, useFormat } from "@/lib/i18n";
import { useFocusFactor, useSaveFocusFactor } from "@/lib/queries";

/**
 * My focus factor (3.H.2, decision 2026-12-28): the share of the scheduled time that really goes to
 * cases. Planning counts schedule × factor. Shown as a percentage, 10–100 %; saved when the field is
 * left or on Enter. The ⓘ opens what it is, how it works and an example.
 */
export function FocusFactorField({ me }: { me: string | null | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const factor = useFocusFactor(me);
  const save = useSaveFocusFactor(me);
  const [text, setText] = useState<string | null>(null);
  const [info, setInfo] = useState(false);
  if (!factor.isSuccess) return null;
  const percent = Math.round(factor.data * 100);
  const typed = text === null ? null : Number(text.replace(",", "."));
  const valid = typed === null || (Number.isFinite(typed) && typed >= 10 && typed <= 100);

  function commit() {
    if (typed === null || !valid) return;
    const next = Math.round(typed) / 100;
    if (next !== factor.data) save.mutate(next);
    setText(null);
  }

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2 text-sm">
        <label htmlFor="focus-factor">{t("focus.label")}</label>
        <span className={`flex w-20 items-center rounded-md border bg-white pr-2 focus-within:border-zinc-900 ${valid ? "border-zinc-300" : "border-red-400"}`}>
          <input id="focus-factor" inputMode="numeric" value={text ?? String(percent)} aria-invalid={!valid}
            onChange={(e) => setText(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") setText(null); }}
            className="w-full min-w-0 rounded-md bg-transparent px-2 py-1 text-right tabular-nums outline-none" />
          <span className="text-zinc-500">%</span>
        </span>
        <button type="button" onClick={() => setInfo(true)} aria-label={t("focus.infoButton")} title={t("focus.infoButton")}
          className="flex h-6 w-6 items-center justify-center rounded-full border border-zinc-300 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
          i
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500">{t("focus.short", { hours: format.hours(480 * percent / 100) })}</p>
      {!valid && <p className="mt-1 text-xs text-red-600">{t("focus.invalid")}</p>}
      {(factor.isError || save.isError) && <p className="mt-1 text-xs text-red-600">{errorText(factor.error ?? save.error)}</p>}
      {info && createPortal(<FocusInfo onClose={() => setInfo(false)} />, document.body)}
    </div>
  );
}

function FocusInfo({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="m-auto w-[28rem] max-w-[calc(100vw-2rem)] rounded-xl bg-white p-0 shadow-xl backdrop:bg-black/30">
      <div className="space-y-3 p-5 text-sm text-zinc-700">
        <h2 className="text-base font-semibold text-zinc-900">{t("focus.infoTitle")}</h2>
        <p>{t("focus.what")}</p>
        <p>{t("focus.how")}</p>
        <div className="rounded-md bg-zinc-50 p-3">
          <p className="font-medium text-zinc-900">{t("focus.exampleTitle")}</p>
          <p className="mt-1">{t("focus.example")}</p>
        </div>
        <p>{t("focus.tip")}</p>
        <div className="text-right">
          <button type="button" onClick={onClose} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm text-white hover:bg-zinc-700">{t("personCard.close")}</button>
        </div>
      </div>
    </dialog>
  );
}

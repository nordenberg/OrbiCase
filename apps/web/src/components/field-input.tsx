"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Json } from "@orbicase/shared";
import type { ProjectField } from "@/lib/queries";

export type FieldPerson = { user_id: string; display_name: string | null };
const INPUT = "w-full rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

/**
 * One input for a field's value, by its type (3.C): a case's value or a field's default. Text and
 * numbers save when leaving the field, the rest on change; null clears. The database checks it.
 */
export function FieldInput({ field, value, onSave, people, me, label }: {
  field: ProjectField; value: Json | undefined; onSave: (v: Json | null) => void;
  people: FieldPerson[]; me: string | undefined; label?: string;
}) {
  const { t } = useTranslation();
  const v = value;
  const aria = label ?? field.label;
  switch (field.type) {
    case "text":
      return <TextValue key={String(v ?? "")} aria={aria} value={typeof v === "string" ? v : ""} onSave={(x) => onSave(x || null)} />;
    case "number":
      return (
        <TextValue key={String(v ?? "")} aria={aria} numeric value={typeof v === "number" ? String(v) : ""}
          onSave={(x) => {
            const n = Number(x.replace(",", "."));
            if (x === "") onSave(null);
            else if (Number.isFinite(n)) onSave(n);
          }} />
      );
    case "date":
      return <input type="date" aria-label={aria} value={typeof v === "string" ? v : ""} onChange={(e) => onSave(e.target.value || null)} className={INPUT} />;
    case "boolean":
      return (
        <select aria-label={aria} value={v === true ? "yes" : v === false ? "no" : ""} className={INPUT}
          onChange={(e) => onSave(e.target.value === "" ? null : e.target.value === "yes")}>
          <option value="">{t("fields.choose")}</option>
          <option value="yes">{t("fields.yes")}</option>
          <option value="no">{t("fields.no")}</option>
        </select>
      );
    case "choice":
      return (
        <select aria-label={aria} value={typeof v === "string" ? v : ""} onChange={(e) => onSave(e.target.value || null)} className={INPUT}>
          <option value="">{t("fields.choose")}</option>
          {typeof v === "string" && !field.options?.includes(v) && <option value={v}>{v}</option>}
          {field.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    case "person":
      return (
        <select aria-label={aria} value={typeof v === "string" ? v : ""} onChange={(e) => onSave(e.target.value || null)} className={INPUT}>
          <option value="">{t("fields.choose")}</option>
          {typeof v === "string" && !people.some((p) => p.user_id === v) && <option value={v}>{t("common.unknown")}</option>}
          {people.map((p) => (
            <option key={p.user_id} value={p.user_id}>
              {p.user_id === me ? t("common.you") : (p.display_name ?? t("common.unknown"))}
            </option>
          ))}
        </select>
      );
  }
}

/** Free text or a number; saved when leaving the field or pressing Enter. */
function TextValue({ value, numeric, aria, onSave }: { value: string; numeric?: boolean; aria: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <input
      inputMode={numeric ? "decimal" : undefined}
      aria-label={aria}
      value={text}
      maxLength={2000}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (text.trim() !== value) onSave(text.trim()); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className={INPUT}
    />
  );
}

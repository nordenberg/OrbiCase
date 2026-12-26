"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui";
import { useErrorText } from "@/lib/i18n";
import { useProjectFields, useSaveProjectFields, type FieldType, type ProjectField } from "@/lib/queries";

const TYPES: FieldType[] = ["text", "number", "date", "boolean", "choice", "person"];
const INPUT = "rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

const splitOptions = (s: string) => s.split(",").map((o) => o.trim()).filter(Boolean);

/**
 * A case's own fields (3.C, 0042, 0043): they apply to it and every case below it. Shows the
 * ones inherited from above too. Its owners and the organization's admin add, rename and remove
 * them; a field's type is locked. The whole list is saved at once; the database checks it.
 * Without own fields the card is shown only where fields make sense: on a main case.
 */
export function ProjectFieldsCard({ projectId, isMain }: { projectId: string; isMain: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const info = useProjectFields(projectId);
  const save = useSaveProjectFields(projectId);
  const d = info.data;
  if (info.isError) return null;
  if (!d) return null;
  const own = d.own;
  if (own.length === 0 && (!isMain || !d.can_edit)) return null;
  const commit = (next: ProjectField[]) => save.mutate(next);

  return (
    <Card title={t("fields.title")}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-zinc-500">{t("fields.help")}</p>
        {!d.included && <p className="text-xs text-amber-700">{t("fields.notIncluded")}</p>}
        {d.inherited.length > 0 && (
          <ul className="space-y-1">
            {d.inherited.map((f) => (
              <li key={f.key} className="flex items-baseline justify-between gap-2 text-zinc-600">
                <span>{f.label} <span className="text-xs text-zinc-400">· {t(`fields.types.${f.type}`)}</span></span>
                <span className="text-xs text-zinc-400">{t("fields.inherited", { project: f.project_title })}</span>
              </li>
            ))}
          </ul>
        )}
        {own.length === 0 && d.inherited.length === 0 && <p className="text-xs text-zinc-500">{t("fields.none")}</p>}
        <ul className="space-y-2">
          {own.map((f, i) => (
            <OwnField key={f.key} field={f} canEdit={d.can_edit && d.included}
              onChange={(next) => commit(own.map((x, j) => (j === i ? next : x)))}
              onRemove={() => { if (window.confirm(t("fields.removeConfirm", { label: f.label }))) commit(own.filter((_, j) => j !== i)); }} />
          ))}
        </ul>
        {d.can_edit && d.included ? (
          <AddField onAdd={(f) => commit([...own, f])} pending={save.isPending} />
        ) : !d.can_edit && <p className="text-xs text-zinc-500">{t("fields.readOnly")}</p>}
        {save.isError && <p className="text-xs text-red-600">{errorText(save.error)}</p>}
      </div>
    </Card>
  );
}

function OwnField({ field, canEdit, onChange, onRemove }: {
  field: ProjectField & { key: string }; canEdit: boolean; onChange: (f: ProjectField) => void; onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(field.label);
  const [unit, setUnit] = useState(field.unit ?? "");
  const [options, setOptions] = useState((field.options ?? []).join(", "));
  if (!canEdit) {
    return (
      <li className="flex items-baseline gap-2">
        <span>{field.label}</span>
        <span className="text-xs text-zinc-400">· {t(`fields.types.${field.type}`)}{field.unit ? ` (${field.unit})` : ""}</span>
        {field.type === "choice" && <span className="text-xs text-zinc-400">: {field.options?.join(", ")}</span>}
      </li>
    );
  }
  const commit = () => {
    const next: ProjectField = { key: field.key, label: label.trim(), type: field.type };
    if (field.type === "number" && unit.trim()) next.unit = unit.trim();
    if (field.type === "choice") next.options = splitOptions(options);
    if (!next.label) { setLabel(field.label); return; }
    const same = next.label === field.label && (next.unit ?? "") === (field.unit ?? "")
      && (next.options ?? []).join("\n") === (field.options ?? []).join("\n");
    if (!same) onChange(next);
  };
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); };
  return (
    <li className="space-y-1">
      <div className="flex items-center gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={commit} onKeyDown={enter} maxLength={100}
          aria-label={t("fields.label")} className={`${INPUT} min-w-0 flex-1`} />
        <span className="text-xs text-zinc-500" title={t("fields.typeLocked")}>{t(`fields.types.${field.type}`)}</span>
        {field.type === "number" && (
          <input value={unit} onChange={(e) => setUnit(e.target.value)} onBlur={commit} onKeyDown={enter} maxLength={20}
            placeholder={t("fields.unit")} aria-label={t("fields.unit")} className={`${INPUT} w-20`} />
        )}
        <button type="button" onClick={onRemove} title={t("fields.remove")} aria-label={t("fields.remove")}
          className="px-1 text-zinc-400 hover:text-red-700">×</button>
      </div>
      {field.type === "choice" && (
        <input value={options} onChange={(e) => setOptions(e.target.value)} onBlur={commit} onKeyDown={enter}
          placeholder={t("fields.options")} aria-label={t("fields.options")} className={`${INPUT} w-full text-xs`} />
      )}
    </li>
  );
}

function AddField({ onAdd, pending }: { onAdd: (f: ProjectField) => void; pending: boolean }) {
  const { t } = useTranslation();
  const [label, setLabel] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [unit, setUnit] = useState("");
  const [options, setOptions] = useState("");
  const ready = label.trim() && (type !== "choice" || splitOptions(options).length > 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const f: ProjectField = { label: label.trim(), type };
    if (type === "number" && unit.trim()) f.unit = unit.trim();
    if (type === "choice") f.options = splitOptions(options);
    onAdd(f);
    setLabel(""); setUnit(""); setOptions("");
  };
  return (
    <form onSubmit={submit} className="space-y-1 border-t border-zinc-200 pt-3">
      <div className="flex items-center gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("fields.label")} aria-label={t("fields.label")}
          maxLength={100} className={`${INPUT} min-w-0 flex-1`} />
        <select value={type} onChange={(e) => setType(e.target.value as FieldType)} aria-label={t("fields.type")} className={INPUT}>
          {TYPES.map((x) => <option key={x} value={x}>{t(`fields.types.${x}`)}</option>)}
        </select>
        {type === "number" && (
          <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={t("fields.unit")} aria-label={t("fields.unit")}
            maxLength={20} className={`${INPUT} w-20`} />
        )}
      </div>
      {type === "choice" && (
        <input value={options} onChange={(e) => setOptions(e.target.value)} placeholder={t("fields.options")}
          aria-label={t("fields.options")} className={`${INPUT} w-full text-xs`} />
      )}
      <button type="submit" disabled={!ready || pending}
        className="rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-700 disabled:opacity-40">
        {t("fields.add")}
      </button>
    </form>
  );
}

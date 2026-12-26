"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Json } from "@orbicase/shared";
import { FieldInput, type FieldPerson } from "@/components/field-input";
import { useErrorText } from "@/lib/i18n";
import { useProjectFields, useSaveProjectFields, type FieldType, type ProjectField } from "@/lib/queries";

const TYPES: FieldType[] = ["text", "number", "date", "boolean", "choice", "person"];
const INPUT = "rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm";

const splitOptions = (s: string) => s.split(",").map((o) => o.trim()).filter(Boolean);

/** Whether I may set up the case's fields: the gear in the details' header shows only then. */
export function useCanSetUpFields(caseId: string) {
  return useProjectFields(caseId).data?.can_edit ?? false;
}

/** The gear that switches the details card to the field settings and back. */
export function FieldsGear({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onToggle} aria-pressed={open} title={open ? t("fields.done") : t("fields.settings")}
      aria-label={open ? t("fields.done") : t("fields.settings")}
      className={`rounded px-1.5 text-sm leading-6 ${open ? "bg-zinc-800 text-white" : "text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900"}`}>
      ⚙
    </button>
  );
}

/**
 * The case's own fields (3.C, 0042–0044): they apply to it and every case below it. Its owners
 * and the organization's admin add, rename, reorder and remove them and set defaults, which new
 * cases below start with. A field's type is locked. Fields inherited from above are shown
 * read-only. The whole list is saved on every change; the database checks it.
 */
export function FieldsSettings({ caseId, people, me, onDone }: {
  caseId: string; people: FieldPerson[]; me: string | undefined; onDone: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const info = useProjectFields(caseId);
  const save = useSaveProjectFields(caseId);
  const d = info.data;
  if (!d) return null;
  const own = d.own;
  const editable = d.can_edit && d.included;
  const commit = (next: ProjectField[]) => save.mutate(next);
  const move = (i: number, by: -1 | 1) => {
    const next = [...own];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    commit(next);
  };

  return (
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
      <ul className="space-y-3">
        {own.map((f, i) => (
          <OwnField key={f.key} field={f} editable={editable} people={people} me={me}
            first={i === 0} last={i === own.length - 1} onMove={(by) => move(i, by)}
            onChange={(next) => commit(own.map((x, j) => (j === i ? next : x)))}
            onRemove={() => { if (window.confirm(t("fields.removeConfirm", { label: f.label }))) commit(own.filter((_, j) => j !== i)); }} />
        ))}
      </ul>
      {editable && <AddField onAdd={(f) => commit([...own, f])} pending={save.isPending} />}
      {save.isError && <p className="text-xs text-red-600">{errorText(save.error)}</p>}
      <button type="button" onClick={onDone}
        className="rounded-md bg-zinc-800 px-3 py-1 text-xs font-medium text-white hover:bg-zinc-700">
        {t("fields.done")}
      </button>
    </div>
  );
}

function OwnField({ field, editable, people, me, first, last, onMove, onChange, onRemove }: {
  field: ProjectField & { key: string }; editable: boolean; people: FieldPerson[]; me: string | undefined;
  first: boolean; last: boolean; onMove: (by: -1 | 1) => void; onChange: (f: ProjectField) => void; onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(field.label);
  const [unit, setUnit] = useState(field.unit ?? "");
  const [options, setOptions] = useState((field.options ?? []).join(", "));
  if (!editable) {
    return (
      <li className="flex items-baseline gap-2">
        <span>{field.label}</span>
        <span className="text-xs text-zinc-400">· {t(`fields.types.${field.type}`)}{field.unit ? ` (${field.unit})` : ""}</span>
      </li>
    );
  }
  // Everything but the default comes from the inputs; the default is changed on its own.
  const build = (def: Json | undefined): ProjectField | null => {
    const next: ProjectField = { key: field.key, label: label.trim(), type: field.type };
    if (field.type === "number" && unit.trim()) next.unit = unit.trim();
    if (field.type === "choice") next.options = splitOptions(options);
    if (def !== undefined && def !== null) next.default = def;
    return next.label ? next : null;
  };
  const commit = () => {
    const next = build(field.default);
    if (!next) { setLabel(field.label); return; }
    const same = next.label === field.label && (next.unit ?? "") === (field.unit ?? "")
      && (next.options ?? []).join("\n") === (field.options ?? []).join("\n");
    if (!same) onChange(next);
  };
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); };
  const arrow = "px-1 text-zinc-400 hover:text-zinc-900 disabled:opacity-30";
  return (
    <li className="space-y-1 rounded-md border border-zinc-200 p-2">
      <div className="flex items-center gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={commit} onKeyDown={enter} maxLength={100}
          aria-label={t("fields.label")} className={`${INPUT} min-w-0 flex-1`} />
        <span className="text-xs text-zinc-500" title={t("fields.typeLocked")}>{t(`fields.types.${field.type}`)}</span>
        <button type="button" disabled={first} onClick={() => onMove(-1)} title={t("fields.up")} aria-label={t("fields.up")} className={arrow}>↑</button>
        <button type="button" disabled={last} onClick={() => onMove(1)} title={t("fields.down")} aria-label={t("fields.down")} className={arrow}>↓</button>
        <button type="button" onClick={onRemove} title={t("fields.remove")} aria-label={t("fields.remove")}
          className="px-1 text-zinc-400 hover:text-red-700">×</button>
      </div>
      {field.type === "number" && (
        <input value={unit} onChange={(e) => setUnit(e.target.value)} onBlur={commit} onKeyDown={enter} maxLength={20}
          placeholder={t("fields.unit")} aria-label={t("fields.unit")} className={`${INPUT} w-full text-xs`} />
      )}
      {field.type === "choice" && (
        <input value={options} onChange={(e) => setOptions(e.target.value)} onBlur={commit} onKeyDown={enter}
          placeholder={t("fields.options")} aria-label={t("fields.options")} className={`${INPUT} w-full text-xs`} />
      )}
      <label className="grid grid-cols-[6.5rem_1fr] items-center gap-2">
        <span className="text-xs text-zinc-500">{t("fields.default")}</span>
        <FieldInput field={field} value={field.default} people={people} me={me} label={t("fields.default")}
          onSave={(v) => { const next = build(v ?? undefined); if (next) onChange(next); }} />
      </label>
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
      </div>
      {type === "number" && (
        <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder={t("fields.unit")} aria-label={t("fields.unit")}
          maxLength={20} className={`${INPUT} w-full text-xs`} />
      )}
      {type === "choice" && (
        <input value={options} onChange={(e) => setOptions(e.target.value)} placeholder={t("fields.options")}
          aria-label={t("fields.options")} className={`${INPUT} w-full text-xs`} />
      )}
      <button type="submit" disabled={!ready || pending}
        className="rounded-md border border-zinc-300 bg-white px-3 py-1 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-40">
        {t("fields.add")}
      </button>
    </form>
  );
}

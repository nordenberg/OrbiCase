"use client";

import { useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  MAX_FILE_BYTES, openCaseFile, useCaseFiles, useMe, usePeople, useRemoveFile, useUploadFiles,
} from "@/lib/queries";

type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean };

/**
 * The case's files (3.F, decision 2026-12-21): one list. By default only what was added to
 * the case itself (and its description); the thread's attachments with the checkbox.
 */
export function Files({ caseId }: { caseId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const me = useMe().data;
  const [includeThread, setIncludeThread] = useState(false);
  const files = useCaseFiles(caseId, includeThread);
  const people = (usePeople(caseId).data ?? []) as Person[];
  const iAmOwner = people.some((p) => p.user_id === me && p.role === "owner");
  const upload = useUploadFiles(caseId);
  const remove = useRemoveFile(caseId);
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [tooLarge, setTooLarge] = useState<string[]>([]);
  const [openError, setOpenError] = useState<unknown>(null);

  function add(list: FileList | null) {
    const all = Array.from(list ?? []);
    setTooLarge(all.filter((f) => f.size > MAX_FILE_BYTES).map((f) => f.name));
    const ok = all.filter((f) => f.size <= MAX_FILE_BYTES);
    if (ok.length) upload.mutate(ok);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    add(e.dataTransfer.files);
  }

  const nameOf = (id: string | null) =>
    id === me ? t("common.you") : (people.find((p) => p.user_id === id)?.display_name ?? t("common.unknown"));
  const rows = files.data ?? [];

  return (
    <section
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={`mt-6 rounded-lg border p-4 ${dragging ? "border-blue-400 bg-blue-50" : "border-zinc-200"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-700">
          {t("files.title")} {rows.length > 0 && <span className="font-normal text-zinc-500">({rows.length})</span>}
        </h2>
        <label className="flex items-center gap-1.5 text-xs text-zinc-500">
          <input type="checkbox" checked={includeThread} onChange={(e) => setIncludeThread(e.target.checked)} />
          {t("files.includeThread")}
        </label>
      </div>

      {files.isSuccess && rows.length === 0 && <p className="mt-2 text-sm text-zinc-400">{t("files.empty")}</p>}
      {files.isError && <p className="mt-2 text-sm text-red-600">{errorText(files.error)}</p>}

      {rows.length > 0 && (
        <ul className="mt-2 divide-y divide-zinc-100">
          {rows.map((f) => (
            <li key={f.file_id} className="group flex items-center gap-3 py-2 text-sm">
              <span className="w-10 shrink-0 rounded bg-zinc-100 px-1 py-0.5 text-center text-[10px] uppercase text-zinc-500">
                {extension(f.file_name)}
              </span>
              <button
                onClick={() => openCaseFile(f.storage_path, f.file_name).catch(setOpenError)}
                className="min-w-0 flex-1 truncate text-left text-blue-700 hover:underline"
                title={f.file_name}
              >
                {f.file_name}
              </button>
              <span className="shrink-0 text-xs text-zinc-400">
                {f.source === "thread" && `${t("files.fromThread")} · `}
                {f.source === "description" && `${t("files.fromDescription")} · `}
                {nameOf(f.added_by)} · {format.relative(f.created_at)} · {format.fileSize(f.size_bytes)}
              </span>
              {f.source !== "thread" && (f.added_by === me || iAmOwner) && (
                <button
                  onClick={() => { if (confirm(t("files.confirmRemove", { name: f.file_name }))) remove.mutate(f.file_id); }}
                  className="shrink-0 text-xs text-zinc-400 opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                >
                  {t("files.remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-center gap-2 text-sm">
        <button
          onClick={() => input.current?.click()}
          disabled={upload.isPending}
          className="rounded-md border border-zinc-300 px-3 py-1 hover:bg-zinc-50 disabled:opacity-40"
        >
          {upload.isPending ? t("files.uploading") : t("files.add")}
        </button>
        <span className="text-xs text-zinc-400">{t("files.dropHint")}</span>
        <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </div>

      {tooLarge.map((n) => <p key={n} className="mt-1 text-xs text-red-600">{t("files.tooLarge", { name: n })}</p>)}
      {upload.isError && <p className="mt-1 text-xs text-red-600">{errorText(upload.error)}</p>}
      {remove.isError && <p className="mt-1 text-xs text-red-600">{errorText(remove.error)}</p>}
      {openError != null && <p className="mt-1 text-xs text-red-600">{errorText(openError as { message?: string })}</p>}
    </section>
  );
}

function extension(name: string) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1] : "·";
}

"use client";

import { useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { BarButton, Card } from "@/components/ui";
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
    <Card
      title={t("files.title")}
      meta={rows.length > 0 ? `(${rows.length})` : null}
      actions={
        <>
          <BarButton onClick={() => input.current?.click()} disabled={upload.isPending}>
            {upload.isPending ? t("files.uploading") : t("files.add")}
          </BarButton>
        </>
      }
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={dragging ? "border-blue-400 ring-2 ring-blue-200" : ""}
    >
      <label className="mb-3 flex items-center gap-1.5 text-xs text-zinc-500">
        <input type="checkbox" checked={includeThread} onChange={(e) => setIncludeThread(e.target.checked)} />
        {t("files.includeThread")}
      </label>
      {files.isSuccess && rows.length === 0 && <p className="text-sm text-zinc-400">{t("files.empty")}</p>}
      {files.isError && <p className="text-sm text-red-600">{errorText(files.error)}</p>}

      {rows.length > 0 && (
        <ul className="-mb-2 divide-y divide-zinc-100 border-t border-zinc-100">
          {rows.map((f) => (
            <li key={f.file_id} className="group flex items-center gap-3 py-2 text-sm">
              <span className="w-10 shrink-0 rounded bg-zinc-100 px-1 py-0.5 text-center text-[10px] uppercase text-zinc-500">
                {extension(f.file_name)}
              </span>
              <span className="min-w-0 flex-1">
                <button
                  onClick={() => openCaseFile(f.storage_path, f.file_name).catch(setOpenError)}
                  className="block max-w-full truncate text-left text-blue-700 hover:underline"
                  title={f.file_name}
                >
                  {f.file_name}
                </button>
                <span className="block truncate text-xs text-zinc-400">
                  {f.source === "thread" && `${t("files.fromThread")} · `}
                  {f.source === "description" && `${t("files.fromDescription")} · `}
                  {nameOf(f.added_by)} · {format.relative(f.created_at)} · {format.fileSize(f.size_bytes)}
                </span>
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

      <p className={`text-xs ${dragging ? "text-blue-700" : "text-zinc-400"} ${rows.length > 0 ? "mt-4" : "mt-1"}`}>{t("files.dropHere")}</p>
      <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />

      {tooLarge.map((n) => <p key={n} className="mt-1 text-xs text-red-600">{t("files.tooLarge", { name: n })}</p>)}
      {upload.isError && <p className="mt-1 text-xs text-red-600">{errorText(upload.error)}</p>}
      {remove.isError && <p className="mt-1 text-xs text-red-600">{errorText(remove.error)}</p>}
      {openError != null && <p className="mt-1 text-xs text-red-600">{errorText(openError as { message?: string })}</p>}
    </Card>
  );
}

function extension(name: string) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1] : "·";
}

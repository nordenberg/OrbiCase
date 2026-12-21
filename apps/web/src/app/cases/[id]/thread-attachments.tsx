"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { useErrorText, useFormat } from "@/lib/i18n";
import { isCompressibleImage, toWebp } from "@/lib/images";
import { MAX_FILE_BYTES, openCaseFile, uploadCaseFile, useCaseFiles, useImageUrl } from "@/lib/queries";

type Pending = { key: string; name: string; fileId?: string; path?: string; error?: unknown };

/**
 * Files attached while writing a post (3.F). Each file is uploaded at once and reserved for the case;
 * it becomes visible to others only when the post is sent (post_message links them).
 */
export function useAttachments(caseId: string) {
  const [items, setItems] = useState<Pending[]>([]);

  function patch(key: string, p: Partial<Pending>) {
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));
  }

  async function add(files: File[]) {
    for (const original of files) {
      const key = crypto.randomUUID();
      setItems((xs) => [...xs, { key, name: original.name }]);
      try {
        const file = isCompressibleImage(original) ? await toWebp(original) : original;
        if (file.size > MAX_FILE_BYTES) throw new Error("file_too_large");
        const slot = await uploadCaseFile(caseId, file, "thread");
        patch(key, { name: file.name, fileId: slot.file_id, path: slot.storage_path });
      } catch (error) {
        patch(key, { error });
      }
    }
  }

  return {
    items,
    add,
    remove: (key: string) => setItems((xs) => xs.filter((x) => x.key !== key)),
    reset: () => setItems([]),
    ids: items.filter((x) => x.fileId).map((x) => x.fileId!),
    busy: items.some((x) => !x.fileId && !x.error),
    /** Paste: screenshots and copied files become attachments; plain text is pasted as usual. */
    onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData.files);
      if (files.length === 0) return;
      e.preventDefault();
      void add(files);
    },
    dropProps: {
      onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); },
      onDrop: (e: DragEvent) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        void add(Array.from(e.dataTransfer.files));
      },
    },
  };
}

type Attachments = ReturnType<typeof useAttachments>;

/** The 📎 button. */
export function AttachButton({ a }: { a: Attachments }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        title={t("thread.attachTitle")}
        className="rounded-md px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900"
      >
        {t("thread.attach")}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void a.add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </>
  );
}

/** Chips for the files about to be sent, with remove. */
export function PendingFiles({ a }: { a: Attachments }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (a.items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {a.items.map((x) => (
        <li key={x.key} className="flex items-center gap-2 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs">
          {x.path && x.name.endsWith(".webp") ? <Thumb path={x.path} name={x.name} size="h-8 w-8" /> : <span>📄</span>}
          <span className="max-w-48 truncate">{x.name}</span>
          {x.error ? (
            <span className="text-red-600">{errorText(x.error)}</span>
          ) : !x.fileId ? (
            <span className="text-zinc-400">{t("files.uploading")}</span>
          ) : null}
          <button type="button" onClick={() => a.remove(x.key)} title={t("files.remove")} className="text-zinc-400 hover:text-red-600">
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The files attached to a sent post: images as thumbnails, other files as download links. */
export function MessageFiles({ caseId, eventId }: { caseId: string; eventId: string }) {
  const format = useFormat();
  const errorText = useErrorText();
  const [openError, setOpenError] = useState<unknown>(null);
  const files = (useCaseFiles(caseId, true).data ?? []).filter((f) => f.event_id === eventId);
  if (files.length === 0) return null;
  const images = files.filter((f) => f.mime_type.startsWith("image/") && f.mime_type !== "image/svg+xml");
  const others = files.filter((f) => !images.includes(f));
  return (
    <div className="mt-2 space-y-2">
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {images.map((f) => (
            <button
              key={f.file_id}
              type="button"
              onClick={() => openCaseFile(f.storage_path, f.file_name).catch(setOpenError)}
              title={f.file_name}
              className="overflow-hidden rounded-md border border-zinc-300 bg-white"
            >
              <Thumb path={f.storage_path} name={f.file_name} size="max-h-48 max-w-xs" />
            </button>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {others.map((f) => (
            <li key={f.file_id}>
              <button
                type="button"
                onClick={() => openCaseFile(f.storage_path, f.file_name).catch(setOpenError)}
                className="flex items-center gap-1 rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs hover:border-zinc-500"
              >
                📄 <span className="max-w-56 truncate text-blue-700">{f.file_name}</span>
                <span className="text-zinc-400">{format.fileSize(f.size_bytes)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openError != null && <p className="text-xs text-red-600">{errorText(openError)}</p>}
    </div>
  );
}

function Thumb({ path, name, size }: { path: string; name: string; size: string }) {
  const url = useImageUrl(path).data;
  if (!url) return <span className={`block bg-zinc-100 ${size.includes("h-8") ? size : "h-24 w-32"}`} />;
  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage URL
  return <img src={url} alt={name} className={`block object-cover ${size}`} />;
}

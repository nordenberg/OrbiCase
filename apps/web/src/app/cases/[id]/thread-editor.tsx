"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import type { Json } from "@orbicase/shared";
import { StoredImage, imagePaths } from "@/components/stored-image";
import { useErrorText } from "@/lib/i18n";
import { isCompressibleImage, toWebp } from "@/lib/images";
import { uploadCaseFile } from "@/lib/queries";
import { AttachButton, PendingFiles, useAttachments } from "./thread-attachments";

const EXTENSIONS = [StarterKit.configure({ heading: false }), StoredImage];

/** Plain text (older posts, email) as a document, without reading it as HTML. */
export function textToDoc(text: string) {
  return {
    type: "doc",
    content: text.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
  };
}

export type Draft = { text: string; json: Json | null; files: string[] };

/**
 * The thread's writing box (decision 2026-12-21): the same editor as the description, images pasted or
 * dropped land in the text (→ WebP), other files become attachments. Ctrl+Enter sends.
 */
export function useThreadDraft(caseId: string, opts: { placeholder: string; initial?: unknown; autofocus?: boolean; onSubmit: () => void; onEscape?: () => void }) {
  const { t } = useTranslation();
  const files = useAttachments(caseId);
  const [inline, setInline] = useState<{ fileId: string; path: string }[]>([]);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [empty, setEmpty] = useState(true);
  const editorRef = useRef<Editor | null>(null);
  const handlers = useRef(opts);
  useEffect(() => { handlers.current = opts; });

  async function insertImages(list: File[]) {
    setUploadError(null);
    for (const file of list) {
      setUploading((n) => n + 1);
      try {
        const slot = await uploadCaseFile(caseId, await toWebp(file), "thread");
        setInline((xs) => [...xs, { fileId: slot.file_id, path: slot.storage_path }]);
        editorRef.current?.chain().focus().setImage({ src: slot.storage_path, alt: t("description.imageAlt") }).run();
      } catch (err) {
        setUploadError(err);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  function take(list: File[]) {
    const images = list.filter(isCompressibleImage);
    const others = list.filter((f) => !images.includes(f));
    if (images.length) void insertImages(images);
    if (others.length) void files.add(others);
  }

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: opts.autofocus ? "end" : false,
    extensions: [...EXTENSIONS, Placeholder.configure({ placeholder: opts.placeholder })],
    content: (opts.initial as object | undefined) ?? "",
    editorProps: {
      attributes: { class: "case-doc thread-doc" },
      handlePaste: (_view, event) => {
        const list = Array.from(event.clipboardData?.files ?? []);
        if (!list.length) return false;
        event.preventDefault();
        take(list);
        return true;
      },
      handleDrop: (_view, event) => {
        const list = Array.from(event.dataTransfer?.files ?? []);
        if (!list.length) return false;
        event.preventDefault();
        take(list);
        return true;
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { handlers.current.onSubmit(); return true; }
        if (event.key === "Escape" && handlers.current.onEscape) { handlers.current.onEscape(); return true; }
        return false;
      },
    },
    onCreate: ({ editor }) => setEmpty(editor.isEmpty),
    onUpdate: ({ editor }) => setEmpty(editor.isEmpty),
  });
  useEffect(() => { editorRef.current = editor; }, [editor]);

  const busy = uploading > 0 || files.busy;

  return {
    editor,
    files,
    busy,
    uploadError,
    hasContent: !empty || files.ids.length > 0,
    /** What to send: plain text, the document (null when it is just text), and the files to link. */
    collect(): Draft {
      const ed = editorRef.current;
      if (!ed) return { text: "", json: null, files: files.ids };
      const doc = ed.getJSON();
      const used = imagePaths(doc);
      const inlineIds = inline.filter((x) => used.has(x.path)).map((x) => x.fileId);
      return {
        text: ed.getText({ blockSeparator: "\n" }).trim(),
        json: ed.isEmpty ? null : (doc as Json),
        files: [...inlineIds, ...files.ids],
      };
    },
    reset() {
      editorRef.current?.commands.clearContent(true);
      setInline([]);
      files.reset();
    },
    take,
  };
}

type DraftApi = ReturnType<typeof useThreadDraft>;

/** The box itself: editor, pending files and a row with 📎 plus the caller's buttons. */
export function ThreadEditor({ d, tone = "plain", children }: { d: DraftApi; tone?: "plain" | "private"; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return (
    <div className="space-y-2">
      <div
        className={`rounded-lg border px-3 py-2 text-sm focus-within:border-zinc-900 ${
          tone === "private" ? "border-amber-300 bg-amber-50" : "border-zinc-300 bg-white"
        }`}
      >
        <EditorContent editor={d.editor} />
      </div>
      <PendingFiles a={d.files} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <AttachButton onFiles={d.take} />
          {d.busy && <span className="text-zinc-500">{t("files.uploading")}</span>}
          {d.uploadError != null && <span className="text-red-600">{errorText(d.uploadError)}</span>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** A sent post's document, read-only. */
export function RichText({ doc }: { doc: Json }) {
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: EXTENSIONS,
    content: doc as object,
    editorProps: { attributes: { class: "case-doc thread-doc" } },
  });
  useEffect(() => { if (editor && !editor.isDestroyed) editor.commands.setContent(doc as object); }, [editor, doc]);
  return <EditorContent editor={editor} className="text-sm" />;
}

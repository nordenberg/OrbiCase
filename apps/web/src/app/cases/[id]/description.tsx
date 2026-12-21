"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState,
  type Editor, type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import imageCompression from "browser-image-compression";
import type { Json } from "@orbicase/shared";
import { useErrorText } from "@/lib/i18n";
import { uploadCaseFile, useCanContribute, useImageUrl, useUpdateCase } from "@/lib/queries";

/**
 * The case description (3.B, 3.E): Tiptap with checklist (priority 1/2/3 per item) and pasted
 * screenshots (→ WebP → Storage, listed under the case's files as "from the description").
 * Saved a second after typing stops; with two editors at once the last save wins (v1).
 * The document stores only the image's storage path, never a URL.
 */
export function Description({ caseId, initial }: { caseId: string; initial: Json | null }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const canEdit = useCanContribute(caseId).data ?? false;
  const update = useUpdateCase(caseId);
  const [status, setStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const lastSaved = useRef(JSON.stringify(initial ?? null));

  function save() {
    const editor = editorRef.current;
    if (!editor) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const doc = editor.isEmpty ? null : (editor.getJSON() as Json);
    const json = JSON.stringify(doc);
    if (json === lastSaved.current) return setStatus("saved");
    setStatus("saving");
    update.mutate(
      { description_json: doc },
      {
        onSuccess: () => { lastSaved.current = json; setStatus("saved"); },
        onError: () => setStatus("error"),
      },
    );
  }

  async function insertImages(files: File[]) {
    const editor = editorRef.current;
    if (!editor) return;
    setUploadError(null);
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const webp = await imageCompression(file, {
          maxSizeMB: 1, maxWidthOrHeight: 2400, fileType: "image/webp", useWebWorker: true,
        });
        const name = `${file.name.replace(/\.[^.]+$/, "") || "image"}.webp`;
        const slot = await uploadCaseFile(caseId, new File([webp], name, { type: "image/webp" }), "description");
        editor.chain().focus().setImage({ src: slot.storage_path, alt: t("description.imageAlt") }).run();
      } catch (err) {
        setUploadError(err);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [2] } }),
      TaskList,
      PriorityTaskItem.configure({ nested: true }),
      StoredImage,
      Placeholder.configure({ placeholder: t("description.placeholder") }),
    ],
    content: (initial as object | null) ?? "",
    editorProps: {
      attributes: { class: "case-doc" },
      handlePaste: (_view, event) => {
        const images = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!images.length) return false;
        event.preventDefault();
        void insertImages(images);
        return true;
      },
      handleDrop: (_view, event) => {
        const images = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
        if (!images.length) return false;
        event.preventDefault();
        void insertImages(images);
        return true;
      },
    },
    onUpdate: () => {
      setStatus("dirty");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, 1000);
    },
    onBlur: () => save(),
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    editor?.setEditable(canEdit);
  }, [editor, canEdit]);

  // Leaving the page saves what is pending (once, on unmount – not on every render).
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => () => { if (timer.current) saveRef.current(); }, []);

  if (!editor) return null;
  const readOnlyEmpty = !canEdit && editor.isEmpty;

  return (
    <section className="mt-5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-700">{t("description.title")}</h2>
        <span className="text-xs text-zinc-400">
          {uploading > 0 && t("description.imageUploading")}
          {uploading === 0 && status === "saving" && t("description.saving")}
          {uploading === 0 && status === "saved" && t("description.saved")}
          {uploading === 0 && status === "error" && <span className="text-red-600">{t("description.unsaved")}</span>}
        </span>
      </div>
      {canEdit && <Toolbar editor={editor} />}
      {readOnlyEmpty ? (
        <p className="text-sm text-zinc-400">{t("description.empty")}</p>
      ) : (
        <div className={canEdit ? "rounded-md border border-zinc-200 px-3 py-2 focus-within:border-zinc-400" : ""}>
          <EditorContent editor={editor} />
        </div>
      )}
      {canEdit && <p className="mt-1 text-xs text-zinc-400">{t("description.priorityHint")}</p>}
      {status === "error" && update.error && <p className="mt-1 text-xs text-red-600">{errorText(update.error)}</p>}
      {uploadError != null && <p className="mt-1 text-xs text-red-600">{errorText(uploadError as { message?: string })}</p>}
    </section>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      heading: e.isActive("heading"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      task: e.isActive("taskList"),
    }),
  });
  const btn = (active: boolean) =>
    `rounded px-2 py-0.5 text-sm ${active ? "bg-zinc-900 text-white" : "text-zinc-600 hover:bg-zinc-100"}`;
  const chain = () => editor.chain().focus();
  return (
    <div className="mb-1 flex flex-wrap gap-1">
      <button type="button" title={t("description.bold")} className={`${btn(state.bold)} font-bold`} onClick={() => chain().toggleBold().run()}>B</button>
      <button type="button" title={t("description.italic")} className={`${btn(state.italic)} italic`} onClick={() => chain().toggleItalic().run()}>I</button>
      <button type="button" title={t("description.heading")} className={btn(state.heading)} onClick={() => chain().toggleHeading({ level: 2 }).run()}>H</button>
      <button type="button" title={t("description.bulletList")} className={btn(state.bullet)} onClick={() => chain().toggleBulletList().run()}>•</button>
      <button type="button" title={t("description.orderedList")} className={btn(state.ordered)} onClick={() => chain().toggleOrderedList().run()}>1.</button>
      <button type="button" title={t("description.taskList")} className={btn(state.task)} onClick={() => chain().toggleTaskList().run()}>☑</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Checklist item with priority 1 | 2 | 3 | null (3.E). Alt+1/2/3 sets, Alt+0 removes.
// ---------------------------------------------------------------------------
const PriorityTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      priority: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const v = Number(el.getAttribute("data-priority"));
          return v === 1 || v === 2 || v === 3 ? v : null;
        },
        renderHTML: (attrs: { priority?: number | null }) => (attrs.priority ? { "data-priority": String(attrs.priority) } : {}),
      },
    };
  },
  addKeyboardShortcuts() {
    const set = (priority: number | null) => () =>
      this.editor.isActive("taskItem") && this.editor.commands.updateAttributes("taskItem", { priority });
    return {
      ...this.parent?.(),
      "Alt-1": set(1),
      "Alt-2": set(2),
      "Alt-3": set(3),
      "Alt-0": set(null),
    };
  },
  // The built-in node view only refreshes "checked" – keep the priority label in step too.
  addNodeView() {
    const parent = this.parent?.();
    if (!parent) return null;
    return (props) => {
      const view = parent(props);
      const apply = (p: unknown) => {
        if (p) (view.dom as HTMLElement).setAttribute("data-priority", String(p));
        else (view.dom as HTMLElement).removeAttribute("data-priority");
      };
      apply(props.node.attrs.priority);
      const inner = view.update?.bind(view);
      return {
        ...view,
        update: (node, ...rest) => {
          const ok = inner ? inner(node, ...rest) : false;
          if (ok) apply(node.attrs.priority);
          return ok;
        },
      };
    };
  },
});

// ---------------------------------------------------------------------------
// Image whose src is a storage path: shown through a short-lived signed link.
// ---------------------------------------------------------------------------
const StoredImage = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(StoredImageView);
  },
});

function StoredImageView({ node, selected }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const external = /^https?:\/\//.test(src);
  const signed = useImageUrl(external ? null : src).data;
  const url = external ? src : signed;
  return (
    <NodeViewWrapper as="span" className="block">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={String(node.attrs.alt ?? "")} className={selected ? "ProseMirror-selectednode" : ""} />
      ) : (
        <span className="block h-32 w-full animate-pulse rounded-md bg-zinc-100" />
      )}
    </NodeViewWrapper>
  );
}

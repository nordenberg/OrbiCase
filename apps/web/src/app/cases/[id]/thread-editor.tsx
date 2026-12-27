"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Mention from "@tiptap/extension-mention";
import type { Json } from "@orbicase/shared";
import { StoredImage, imagePaths } from "@/components/stored-image";
import { useErrorText } from "@/lib/i18n";
import { isCompressibleImage, toWebp } from "@/lib/images";
import { uploadCaseFile, useMe, usePeople } from "@/lib/queries";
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

/** The open @-list: who matches what was typed, which one is chosen, where the caret is. */
type MentionPick = { id: string; label: string };
type MentionList = { items: MentionPick[]; index: number; rect: DOMRect | null; pick: (p: MentionPick) => void };

/** Who can be mentioned and the open list, outside React so the editor's plugin can read it any time. */
class MentionStore {
  private people: MentionPick[] = [];
  private list: MentionList | null = null;
  private subs = new Set<() => void>();
  subscribe = (l: () => void) => { this.subs.add(l); return () => { this.subs.delete(l); }; };
  current = () => this.list;
  setPeople(p: MentionPick[]) { this.people = p; }
  set(m: MentionList | null) { this.list = m; this.subs.forEach((l) => l()); }
  match(query: string) {
    const q = query.toLocaleLowerCase();
    return this.people.filter((p) => p.label.toLocaleLowerCase().split(/\s+/).some((w) => w.startsWith(q))).slice(0, 8);
  }
}

function mentionExtension(store: MentionStore) {
  return Mention.configure({
    HTMLAttributes: { class: "mention" },
    suggestion: {
      char: "@",
      items: ({ query }) => store.match(query),
      render: () => {
        const show = (p: { items: MentionPick[]; clientRect?: (() => DOMRect | null) | null; command: (p: MentionPick) => void }) =>
          store.set({ items: p.items, index: 0, rect: p.clientRect?.() ?? null, pick: p.command });
        return {
          onStart: show,
          onUpdate: show,
          onExit: () => store.set(null),
          onKeyDown: ({ event }) => {
            const m = store.current();
            if (!m) return false;
            if (event.key === "Escape") { store.set(null); return true; }
            if (!m.items.length) return false;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              const step = event.key === "ArrowDown" ? 1 : -1;
              store.set({ ...m, index: (m.index + step + m.items.length) % m.items.length });
              return true;
            }
            if (event.key === "Enter" || event.key === "Tab") { m.pick(m.items[m.index]); return true; }
            return false;
          },
        };
      },
    },
  });
}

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

  // @-mentions (0068): the case's participants, not me. The database marks only those who can read the post.
  const me = useMe().data;
  const people = usePeople(caseId).data ?? [];
  const [store] = useState(() => new MentionStore());
  const [mentionExt] = useState(() => mentionExtension(store));
  useEffect(() => {
    store.setPeople(people
      .filter((p) => p.role && !p.is_erased && p.user_id !== me && p.display_name)
      .map((p) => ({ id: p.user_id, label: p.display_name })));
  });
  const mention = useSyncExternalStore(store.subscribe, store.current, () => null);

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
    extensions: [...EXTENSIONS, Placeholder.configure({ placeholder: opts.placeholder }), mentionExt],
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
        // With the @-list open, Escape closes the list (the suggestion plugin), not the box.
        if (event.key === "Escape" && handlers.current.onEscape && !store.current()) { handlers.current.onEscape(); return true; }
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
    mention,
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

/** The @-list under the caret: arrows choose, Enter or Tab (or a click) picks, Escape closes. */
function MentionMenu({ m }: { m: MentionList }) {
  const { t } = useTranslation();
  if (!m.rect) return null;
  return createPortal(
    <div style={{ position: "fixed", top: m.rect.bottom + 4, left: m.rect.left }}
      className="z-50 w-60 rounded-lg border border-zinc-300 bg-white p-1 text-sm shadow-lg">
      {m.items.length === 0 ? (
        <p className="px-2 py-1 text-zinc-500">{t("thread.mentionNone")}</p>
      ) : (
        <ul role="listbox">
          {m.items.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === m.index}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); m.pick(p); }}
                className={`w-full truncate rounded px-2 py-1 text-left ${i === m.index ? "bg-blue-50 text-blue-900" : "hover:bg-zinc-100"}`}>
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-zinc-100 px-2 pt-1 text-xs text-zinc-500">{t("thread.mentionHelp")}</p>
    </div>,
    document.body,
  );
}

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
      {d.mention && <MentionMenu m={d.mention} />}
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

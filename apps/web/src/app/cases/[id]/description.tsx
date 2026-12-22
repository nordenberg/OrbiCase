"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState,
  type Editor, type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import { toWebp } from "@/lib/images";
import { StoredImage } from "@/components/stored-image";
import { TextSelection } from "@tiptap/pm/state";
import type { Json } from "@orbicase/shared";
import { Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import { uploadCaseFile, useCanContribute, useMe, usePeople, useUpdateCase } from "@/lib/queries";

/** Names for user ids inside the document (checklist "ticked by"), and my own id. */
type Who = { me: string | null; nameOf: (id: string) => string };
const PeopleContext = createContext<Who>({ me: null, nameOf: (id) => id });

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
  const me = useMe().data ?? null;
  const peopleData = usePeople(caseId).data;
  const who = useMemo<Who>(() => ({
    me,
    nameOf: (id: string) => {
      if (id === me) return t("common.you");
      const p = ((peopleData ?? []) as { user_id: string; display_name: string | null; is_erased: boolean }[])
        .find((x) => x.user_id === id);
      if (!p || p.is_erased) return t("common.deletedUser");
      return p.display_name ?? t("common.unknown");
    },
  }), [me, peopleData, t]);
  const update = useUpdateCase(caseId);
  const [status, setStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const lastSaved = useRef(sameJson(initial ?? null));

  function save() {
    const editor = editorRef.current;
    if (!editor) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const doc = editor.isEmpty ? null : (editor.getJSON() as Json);
    const json = sameJson(doc);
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
        const slot = await uploadCaseFile(caseId, await toWebp(file), "description");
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
      ChecklistList,
      PriorityTaskItem.configure({ nested: true }),
      StoredImage,
      TableKit.configure({ table: { resizable: true } }),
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

  // Someone else saved (live update): take their text – unless I am writing, then mine wins
  // and is saved over it (one writer at a time until collaborative editing, section 2).
  useEffect(() => {
    if (!editor) return;
    const json = sameJson(initial ?? null);
    if (json === lastSaved.current || editor.isFocused || timer.current) return;
    editor.commands.setContent((initial as object | null) ?? "", { emitUpdate: false });
    lastSaved.current = json;
  }, [editor, initial]);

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
    <Card
      title={t("description.title")}
      actions={
        <>
        {canEdit && <Toolbar editor={editor} />}
        <span className="min-w-12 text-right text-zinc-500">
          {uploading > 0 && t("description.imageUploading")}
          {uploading === 0 && status === "saving" && t("description.saving")}
          {uploading === 0 && status === "saved" && t("description.saved")}
          {uploading === 0 && status === "error" && <span className="text-red-600">{t("description.unsaved")}</span>}
        </span>
        </>
      }
    >
      {readOnlyEmpty ? (
        <p className="text-sm text-zinc-400">{t("description.empty")}</p>
      ) : (
        <div className={canEdit ? "rounded-md border border-transparent px-3 py-2 hover:border-zinc-200 focus-within:border-zinc-300" : ""}>
          <PeopleContext.Provider value={who}>
            <EditorContent editor={editor} />
          </PeopleContext.Provider>
        </div>
      )}
      {canEdit && <p className="mt-1 text-xs text-zinc-400">{t("description.priorityHint")}</p>}
      {status === "error" && update.error && <p className="mt-1 text-xs text-red-600">{errorText(update.error)}</p>}
      {uploadError != null && <p className="mt-1 text-xs text-red-600">{errorText(uploadError as { message?: string })}</p>}
    </Card>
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
      table: e.isActive("table"),
    }),
  });
  const btn = (active: boolean) =>
    `h-6 min-w-6 rounded px-1.5 text-sm leading-6 ${active ? "bg-zinc-800 text-white" : "text-zinc-600 hover:bg-zinc-200 hover:text-zinc-900"}`;
  const chain = () => editor.chain().focus();
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-r border-zinc-300 pr-3">
      <button type="button" title={t("description.bold")} className={`${btn(state.bold)} font-bold`} onClick={() => chain().toggleBold().run()}>B</button>
      <button type="button" title={t("description.italic")} className={`${btn(state.italic)} italic`} onClick={() => chain().toggleItalic().run()}>I</button>
      <button type="button" title={t("description.heading")} className={btn(state.heading)} onClick={() => chain().toggleHeading({ level: 2 }).run()}>H</button>
      <button type="button" title={t("description.bulletList")} className={btn(state.bullet)} onClick={() => chain().toggleBulletList().run()}>•</button>
      <button type="button" title={t("description.orderedList")} className={btn(state.ordered)} onClick={() => chain().toggleOrderedList().run()}>1.</button>
      <button type="button" title={t("description.taskList")} className={btn(state.task)} onClick={() => {
        if (!state.task) focusNewPriority = true;
        chain().toggleTaskList().run();
      }}>☑</button>
      <button type="button" title={t("description.table")} className={btn(state.table)} onClick={() => {
        if (!state.table) chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      }}>▦</button>
      {state.table && (
        <span className="ml-1 flex items-center gap-0.5 border-l border-zinc-300 pl-1">
          <button type="button" title={t("description.addRow")} className={btn(false)} onClick={() => chain().addRowAfter().run()}>+≡</button>
          <button type="button" title={t("description.addColumn")} className={btn(false)} onClick={() => chain().addColumnAfter().run()}>+⫼</button>
          <button type="button" title={t("description.deleteRow")} className={btn(false)} onClick={() => chain().deleteRow().run()}>−≡</button>
          <button type="button" title={t("description.deleteColumn")} className={btn(false)} onClick={() => chain().deleteColumn().run()}>−⫼</button>
          <button type="button" title={t("description.deleteTable")} className={`${btn(false)} hover:text-red-600`} onClick={() => chain().deleteTable().run()}>✕</button>
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Checklist item with priority 1 | 2 | 3 | null (3.E), shown as three columns:
// the checkbox, the priority (type 1, 2 or 3 – it turns into a coloured label) and the text.
// Alt+1/2/3 and Alt+0 work from the text as well.
// ---------------------------------------------------------------------------
const PriorityTaskItem = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      priority: {
        default: null,
        keepOnSplit: false, // a new row starts without priority
        parseHTML: (el: HTMLElement) => {
          const v = Number(el.getAttribute("data-priority"));
          return v === 1 || v === 2 || v === 3 ? v : null;
        },
        renderHTML: (attrs: { priority?: number | null }) => (attrs.priority ? { "data-priority": String(attrs.priority) } : {}),
      },
      // Who ticked it (user id – the name is looked up when shown, like in the thread).
      checkedBy: {
        default: null,
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-checked-by"),
        renderHTML: (attrs: { checkedBy?: string | null }) => (attrs.checkedBy ? { "data-checked-by": attrs.checkedBy } : {}),
      },
      // When the item was ticked (ISO time, language-free); shown after the text.
      checkedAt: {
        default: null,
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-checked-at"),
        renderHTML: (attrs: { checkedAt?: string | null }) => (attrs.checkedAt ? { "data-checked-at": attrs.checkedAt } : {}),
      },
    };
  },
  addKeyboardShortcuts() {
    const set = (priority: number | null) => () =>
      this.editor.isActive("taskItem") && this.editor.commands.updateAttributes("taskItem", { priority });
    return {
      ...this.parent?.(),
      Enter: () => {
        const ok = this.editor.commands.splitListItem(this.name);
        if (ok) focusNewPriority = true;
        return ok;
      },
      "Alt-1": set(1),
      "Alt-2": set(2),
      "Alt-3": set(3),
      "Alt-0": set(null),
    };
  },
  // Three columns: done | priority | text (decision 2026-12-21).
  addNodeView() {
    return ReactNodeViewRenderer(TaskRow, { as: "li" });
  },
});

const PRIORITY_STYLE: Record<number, string> = {
  1: "border-red-200 bg-red-100 text-red-700",
  2: "border-amber-200 bg-amber-100 text-amber-800",
  3: "border-zinc-200 bg-zinc-100 text-zinc-600",
};

// Set when a row is created (Enter, or the checklist turned on): that row starts in its
// priority field. Typing 1–3 sets it and moves on to the text; any other character goes
// straight into the text – so a priority is offered, never required.
let focusNewPriority = false;

function TaskRow({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const { t } = useTranslation();
  const checked = Boolean(node.attrs.checked);
  const priority = (node.attrs.priority as number | null) ?? null;
  const checkedAt = (node.attrs.checkedAt as string | null) ?? null;
  const checkedBy = (node.attrs.checkedBy as string | null) ?? null;
  const who = useContext(PeopleContext);
  const format = useFormat();
  const editable = editor.isEditable;
  const prioRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusNewPriority || !editable) return;
    const pos = getPos();
    const sel = editor.state.selection.from;
    if (pos != null && sel > pos && sel < pos + node.nodeSize) {
      focusNewPriority = false;
      prioRef.current?.focus();
    }
    // Only when the row appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** On to the row's text (the editor's cursor never left it), optionally typing a character. */
  function toText(char?: string) {
    const chain = editor.chain().focus();
    if (char) chain.insertContent(char);
    chain.run();
  }

  function setPriority(p: number | null, thenText: boolean) {
    updateAttributes({ priority: p });
    if (thenText) toText();
  }

  return (
    <NodeViewWrapper className={`task-row ${checked ? "is-checked" : ""}`}>
      <span contentEditable={false} className="task-cell">
        <input
          type="checkbox"
          checked={checked}
          disabled={!editable}
          onChange={(e) => {
            updateAttributes({
              checked: e.target.checked,
              checkedAt: e.target.checked ? new Date().toISOString() : null,
              checkedBy: e.target.checked ? who.me : null,
            });
            sortChecklist(editor, getPos());
          }}
          aria-label={t("description.done")}
        />
      </span>
      <span contentEditable={false} className="task-cell">
        <input
          ref={prioRef}
          value={priority ?? ""}
          readOnly={!editable}
          inputMode="numeric"
          maxLength={1}
          placeholder={t("description.priorityPlaceholder")}
          aria-label={t("description.priority")}
          title={t("description.priorityTitle")}
          onChange={(e) => {
            // Fallback for on-screen keyboards that send no key events.
            const v = Number(e.target.value.slice(-1));
            setPriority(v === 1 || v === 2 || v === 3 ? v : null, v === 1 || v === 2 || v === 3);
          }}
          onBlur={() => sortChecklist(editor, getPos())}
          onKeyDown={(e) => {
            if (!editable || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === "1" || e.key === "2" || e.key === "3") {
              e.preventDefault();
              setPriority(Number(e.key), true);
            } else if (e.key === "0" || e.key === "Backspace" || e.key === "Delete") {
              e.preventDefault();
              setPriority(null, false);
            } else if (e.key === "Enter" || e.key === "Escape" || e.key === "ArrowRight" || (e.key === "Tab" && !e.shiftKey)) {
              e.preventDefault();
              toText();
            } else if (e.key.length === 1) {
              e.preventDefault();
              toText(e.key); // no priority wanted – the character starts the text
            }
          }}
          className={`h-5 w-8 rounded-full border text-center text-xs font-semibold outline-none placeholder:text-transparent focus:ring-2 focus:ring-blue-400 focus:placeholder:text-zinc-400 ${
            priority ? PRIORITY_STYLE[priority] : "border-dashed border-zinc-200 bg-transparent focus:border-blue-300 focus:bg-blue-50"
          }`}
        />
      </span>
      <NodeViewContent className="task-text" />
      <span contentEditable={false} className="task-date" title={checkedAt ? format.dateTimeLong(checkedAt) : undefined}>
        {checked && checkedAt ? format.date(checkedAt) : ""}
        {checked && checkedBy ? ` · ${who.nameOf(checkedBy)}` : ""}
      </span>
    </NodeViewWrapper>
  );
}

// ---------------------------------------------------------------------------
// The checklist (decision 2026-12-21): a heading in the user's language above it (shown, not
// stored – the document stays language-free), and the items sorted when a priority is left
// or an item is ticked: open items by priority 1, 2, 3, then without priority; done items last,
// most recently ticked first.
// The sort changes the saved order (stable within each group).
// ---------------------------------------------------------------------------
const ChecklistList = TaskList.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ChecklistView);
  },
});

function ChecklistView({ editor, getPos }: NodeViewProps) {
  const { t } = useTranslation();
  const pos = getPos();
  // Only the outermost list gets the heading (nested checklists sit inside an item).
  const nested = pos != null && pos > 0 && editor.state.doc.resolve(pos).parent.type.name === "taskItem";
  return (
    <NodeViewWrapper className="checklist">
      {!nested && (
        <div contentEditable={false} className="checklist-head">{t("description.checklistTitle")}</div>
      )}
      <NodeViewContent data-type="taskList" />
    </NodeViewWrapper>
  );
}

function sortKey(item: { attrs: Record<string, unknown> }) {
  const p = item.attrs.priority;
  if (item.attrs.checked) return 10; // done: ordered by date only (byCheckedAt)
  return p === 1 || p === 2 || p === 3 ? p : 4;
}

/** Done items: most recently ticked first; those without a date (ticked before dates existed) last. */
function byCheckedAt(a: { attrs: Record<string, unknown> }, b: { attrs: Record<string, unknown> }) {
  if (!a.attrs.checked || !b.attrs.checked) return 0;
  const ta = typeof a.attrs.checkedAt === "string" ? Date.parse(a.attrs.checkedAt) : NaN;
  const tb = typeof b.attrs.checkedAt === "string" ? Date.parse(b.attrs.checkedAt) : NaN;
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return tb - ta;
}

/** Re-order the checklist that contains the item at `itemPos`. */
function sortChecklist(editor: Editor, itemPos: number | undefined) {
  if (itemPos == null) return;
  // Wait for the attribute change to land in the document first.
  queueMicrotask(() => {
    const { state } = editor;
    if (itemPos > state.doc.content.size) return;
    const $pos = state.doc.resolve(itemPos);
    const list = $pos.parent;
    if (list.type.name !== "taskList" || $pos.depth === 0) return;
    const items: { node: typeof list; i: number }[] = [];
    list.forEach((node, _offset, i) => items.push({ node, i }));
    const sorted = [...items].sort((a, b) => sortKey(a.node) - sortKey(b.node) || byCheckedAt(a.node, b.node) || a.i - b.i);
    if (sorted.every((x, i) => x.i === i)) return;
    const from = $pos.before();
    const start = from + 1;

    // Where is the cursor: which item, and how far into it?
    const sel = state.selection.from;
    let cursor: { i: number; offset: number } | null = null;
    let at = start;
    items.forEach(({ node, i }) => {
      if (sel > at && sel < at + node.nodeSize) cursor = { i, offset: sel - at };
      at += node.nodeSize;
    });

    const tr = state.tr.replaceWith(from, from + list.nodeSize, list.type.create(list.attrs, sorted.map((x) => x.node)));
    if (cursor) {
      const { i: ci, offset } = cursor;
      let newAt = start;
      for (const x of sorted) {
        if (x.i === ci) break;
        newAt += x.node.nodeSize;
      }
      tr.setSelection(TextSelection.near(tr.doc.resolve(newAt + offset)));
    }
    editor.view.dispatch(tr);
  });
}

/** JSON with sorted keys: the database (jsonb) does not keep key order, so plain JSON.stringify would differ. */
function sameJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v);
}

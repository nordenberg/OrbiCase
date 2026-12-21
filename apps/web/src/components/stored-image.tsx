"use client";

import { useRef, useState, type PointerEvent } from "react";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import { useImageUrl } from "@/lib/queries";

const MIN_WIDTH = 48;

/**
 * Image whose src is a storage path (description and thread posts): shown through a short-lived
 * signed link. The document stores only the path, never a URL. Selected in an editable document,
 * it can be resized by dragging the corner; the width is saved in the document (px).
 */
export const StoredImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute("width")) || null,
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(StoredImageView);
  },
});

function StoredImageView({ node, selected, editor, updateAttributes }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const external = /^https?:\/\//.test(src);
  const signed = useImageUrl(external ? null : src).data;
  const url = external ? src : signed;
  const saved = typeof node.attrs.width === "number" ? node.attrs.width : null;
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const width = dragWidth ?? saved;

  function startResize(e: PointerEvent<HTMLSpanElement>) {
    if (!img.current) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = img.current.getBoundingClientRect().width;
    const maxW = (img.current.closest(".ProseMirror") as HTMLElement | null)?.clientWidth ?? 2000;
    let w = startW;
    const move = (ev: globalThis.PointerEvent) => {
      w = Math.round(Math.min(maxW, Math.max(MIN_WIDTH, startW + ev.clientX - startX)));
      setDragWidth(w);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      updateAttributes({ width: w });
      setDragWidth(null);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  }

  return (
    <NodeViewWrapper as="span" className="relative block w-fit max-w-full">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={img}
          src={url}
          alt={String(node.attrs.alt ?? "")}
          style={width ? { width: `${width}px` } : undefined}
          className={selected ? "ProseMirror-selectednode" : ""}
        />
      ) : (
        <span className="block h-32 w-64 max-w-full animate-pulse rounded-md bg-zinc-100" />
      )}
      {url && selected && editor.isEditable && (
        <span
          onPointerDown={startResize}
          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-blue-500 shadow"
        />
      )}
    </NodeViewWrapper>
  );
}

/** Storage paths of all images in a Tiptap document. */
export function imagePaths(doc: unknown): Set<string> {
  const out = new Set<string>();
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const node = n as { type?: string; attrs?: { src?: unknown }; content?: unknown[] };
    if (node.type === "image" && typeof node.attrs?.src === "string") out.add(node.attrs.src);
    node.content?.forEach(walk);
  };
  walk(doc);
  return out;
}

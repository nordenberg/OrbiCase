"use client";

import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import Image from "@tiptap/extension-image";
import { useImageUrl } from "@/lib/queries";

/**
 * Image whose src is a storage path (description and thread posts): shown through a short-lived
 * signed link. The document stores only the path, never a URL.
 */
export const StoredImage = Image.extend({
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

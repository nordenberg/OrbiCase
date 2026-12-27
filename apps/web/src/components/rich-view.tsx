"use client";

import type { ReactNode } from "react";
import { useImageUrl } from "@/lib/queries";
import { PersonName } from "@/components/person-name";

/**
 * A saved Tiptap document shown as plain elements – no editor (fast for long threads; the editor
 * starts only when one writes or edits). Built as React elements, never as HTML strings, so text in
 * a document can never become markup. Unknown node types show their content.
 */
type Mark = { type: string; attrs?: Record<string, unknown> };
type DocNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: Mark[]; content?: DocNode[] };

export function RichView({ doc, className = "case-doc thread-doc text-sm" }: { doc: unknown; className?: string }) {
  return <div className={className}>{children(doc as DocNode)}</div>;
}

function children(n: DocNode): ReactNode {
  return (n.content ?? []).map((c, i) => <Node key={i} n={c} />);
}

/** Only web and mail links are followed; anything else (javascript: …) becomes text. */
function safeHref(href: unknown): string | null {
  return typeof href === "string" && /^(https?:|mailto:)/i.test(href) ? href : null;
}

function Node({ n }: { n: DocNode }): ReactNode {
  const kids = children(n);
  switch (n.type) {
    case "text": return <Text n={n} />;
    case "paragraph": return <p>{kids}</p>;
    case "heading": return n.attrs?.level === 3 ? <h3>{kids}</h3> : <h2>{kids}</h2>;
    case "bulletList": return <ul>{kids}</ul>;
    case "orderedList": return <ol start={typeof n.attrs?.start === "number" ? n.attrs.start : undefined}>{kids}</ol>;
    case "listItem": return <li>{kids}</li>;
    case "taskList": return <ul data-type="taskList">{kids}</ul>;
    case "taskItem":
      return (
        <li data-checked={n.attrs?.checked ? "true" : "false"} className="flex gap-2">
          <input type="checkbox" checked={Boolean(n.attrs?.checked)} readOnly disabled className="mt-1" />
          <div>{kids}</div>
        </li>
      );
    case "blockquote": return <blockquote>{kids}</blockquote>;
    case "codeBlock": return <pre><code>{kids}</code></pre>;
    case "hardBreak": return <br />;
    case "mention": return (
      <PersonName id={typeof n.attrs?.id === "string" ? n.attrs.id : null} className="mention">
        @{typeof n.attrs?.label === "string" ? n.attrs.label : ""}
      </PersonName>
    );
    case "horizontalRule": return <hr />;
    case "image": return <StaticImage src={n.attrs?.src} alt={n.attrs?.alt} width={n.attrs?.width} />;
    case "table": return <div className="tableWrapper"><table><tbody>{kids}</tbody></table></div>;
    case "tableRow": return <tr>{kids}</tr>;
    case "tableHeader": return <th>{kids}</th>;
    case "tableCell": return <td>{kids}</td>;
    default: return <>{kids}</>;
  }
}

function Text({ n }: { n: DocNode }) {
  let out: ReactNode = n.text ?? "";
  for (const m of n.marks ?? []) {
    if (m.type === "bold") out = <strong>{out}</strong>;
    else if (m.type === "italic") out = <em>{out}</em>;
    else if (m.type === "strike") out = <s>{out}</s>;
    else if (m.type === "underline") out = <u>{out}</u>;
    else if (m.type === "code") out = <code>{out}</code>;
    else if (m.type === "link") {
      const href = safeHref(m.attrs?.href);
      if (href) out = <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 underline">{out}</a>;
    }
  }
  return <>{out}</>;
}

function StaticImage({ src, alt, width }: { src: unknown; alt: unknown; width: unknown }) {
  const path = typeof src === "string" ? src : "";
  const external = /^https?:\/\//.test(path);
  const signed = useImageUrl(external || !path ? null : path).data;
  const url = external ? path : signed;
  const style = typeof width === "number" ? { width: `${width}px` } : undefined;
  if (!url) return <span className="block h-32 w-64 max-w-full animate-pulse rounded-md bg-zinc-100" />;
  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage URL
  return <img src={url} alt={typeof alt === "string" ? alt : ""} style={style} />;
}

"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  buildCaseTree, CASE_STATUSES, normalizeCaseTitle, statusLabel, type CaseStatus, type TreeNode,
} from "@orbicase/shared";
import {
  useBreadcrumb, useCase, useCreateSubcase, useSubcases, useUpdateCase, useUpdateInboxItem,
} from "@/lib/queries";
import { People, Thread } from "./thread";

export function CaseView() {
  const { id } = useParams<{ id: string }>();
  const query = useCase(id);
  const c = query.data;
  const markRead = useUpdateInboxItem().mutate;

  // Att öppna ärendet markerar min inkorgsrad som läst.
  useEffect(() => {
    if (c) markRead({ case_id: c.id, is_unread: false });
  }, [c, markRead]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <Breadcrumb id={id} />

      {query.isPending && <p className="mt-6 text-sm text-zinc-500">Hämtar…</p>}
      {query.isError && <p className="mt-6 text-sm text-red-600">Kunde inte hämta ärendet: {query.error.message}</p>}
      {query.isSuccess && !c && (
        <p className="mt-6 text-sm text-zinc-500">Ärendet finns inte, eller så har du inte åtkomst till det.</p>
      )}

      {c && (
        // Vänster ~70 %: rubrik och tråd. Höger ~30 %: status, deltagare, underärenden (3.B).
        <div className="mt-3 grid gap-4 lg:grid-cols-[7fr_3fr]">
          <article className="rounded-lg border border-zinc-200 bg-white p-6">
            <h1 className="text-2xl font-semibold">{c.title}</h1>
            <p className="mt-2 text-xs text-zinc-400">
              {c.kind === "project" ? "Projekt · " : ""}
              Skapat {new Date(c.created_at).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" })}
            </p>
            <Thread caseId={c.id} kind={c.kind} orgId={c.owner_org_id} />
          </article>

          <aside className="space-y-6 rounded-lg border border-zinc-200 bg-white p-5">
            <section>
              <h2 className="mb-2 text-sm font-semibold text-zinc-700">Status</h2>
              <StatusPicker id={c.id} status={c.status as CaseStatus} kind={c.kind} />
            </section>
            <People caseId={c.id} />
            {c.depth < 5 ? (
              <Subcases parentId={c.id} parentAncestors={c.ancestor_ids} />
            ) : (
              <p className="text-sm text-zinc-500">Max 6 nivåer – det går inte att skapa underärenden här.</p>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}

function Breadcrumb({ id }: { id: string }) {
  const crumbs = useBreadcrumb(id).data ?? [];
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm text-zinc-500">
      <Link href="/inbox" className="hover:text-zinc-900">Inkorg</Link>
      {crumbs.map((b) => (
        <span key={b.id} className="flex items-center gap-1">
          <span>›</span>
          {b.has_access ? (
            <Link href={`/cases/${b.id}`} className="hover:text-zinc-900">{b.title}</Link>
          ) : (
            <span title="Du har inte åtkomst till det här ärendet">{b.title}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function StatusPicker({ id, status, kind }: { id: string; status: CaseStatus; kind: string }) {
  const update = useUpdateCase(id);
  return (
    <div>
      <select
        value={status}
        onChange={(e) => update.mutate({ status: e.target.value as CaseStatus })}
        className="rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-xs"
        aria-label="Status"
      >
        {CASE_STATUSES.map((s) => (
          <option key={s} value={s}>{statusLabel(s, kind)}</option>
        ))}
      </select>
      {update.isError && <p className="mt-1 text-xs text-red-600">{update.error.message}</p>}
    </div>
  );
}

type Sub = NonNullable<ReturnType<typeof useSubcases>["data"]>[number];

const isDone = (status: string) => status === "resolved" || status === "closed";

/** Alla underärenden i alla nivåer som jag har åtkomst till, oavsett roll (3.A, beslut 2026-12-21). */
function Subcases({ parentId, parentAncestors }: { parentId: string; parentAncestors: string[] }) {
  const subs = useSubcases(parentId);
  const create = useCreateSubcase(parentId, parentId, parentAncestors);
  const [title, setTitle] = useState("");
  const rows = subs.data ?? [];
  const tree = buildCaseTree(parentId, rows);
  const done = rows.filter((r) => isDone(r.status)).length;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t) return;
    create.mutate({ id: crypto.randomUUID(), title: t });
    setTitle("");
  }

  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-zinc-700">
        Underärenden {rows.length > 0 && <span className="font-normal text-zinc-500">· {done}/{rows.length} klara</span>}
      </h2>

      {tree.length > 0 && (
        <ul className="mb-2 rounded-lg border border-zinc-200 py-1">
          {tree.map((n) => <SubcaseNode key={n.item.id} node={n} level={0} />)}
        </ul>
      )}

      <form onSubmit={onSubmit}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Nytt underärende – skriv en rubrik och tryck Enter"
          maxLength={500}
          className="w-full rounded-lg border border-dashed border-zinc-300 px-3 py-2 text-sm outline-none focus:border-solid focus:border-zinc-900"
        />
      </form>
      {create.isError && <p className="mt-1 text-sm text-red-600">Kunde inte skapa: {create.error.message}</p>}
    </section>
  );
}

function SubcaseNode({ node, level }: { node: TreeNode<Sub>; level: number }) {
  const r = node.item;
  return (
    <li>
      <Link
        href={`/cases/${r.id}`}
        className="flex items-center gap-3 py-1.5 pr-3 hover:bg-zinc-50"
        style={{ paddingLeft: 12 + level * 20 }}
      >
        <span className="text-zinc-300">{level > 0 ? "└" : "•"}</span>
        <span className={`min-w-0 flex-1 truncate ${isDone(r.status) ? "text-zinc-400 line-through" : ""}`}>{r.title}</span>
        {node.children.length > 0 && (
          <span className="text-xs text-zinc-400">
            {node.children.filter((c) => isDone(c.item.status)).length}/{node.children.length}
          </span>
        )}
        {r.kind === "project" && <span className="text-xs text-zinc-500">Projekt</span>}
        <span className="text-xs text-zinc-500">{statusLabel(r.status, r.kind)}</span>
      </Link>
      {node.children.length > 0 && (
        <ul>{node.children.map((c) => <SubcaseNode key={c.item.id} node={c} level={level + 1} />)}</ul>
      )}
    </li>
  );
}

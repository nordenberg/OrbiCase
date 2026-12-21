"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { buildThread, normalizeCaseTitle, statusLabel, topicTitleSuggestion } from "@orbicase/shared";
import {
  useConvertTopic, useEvents, useMe, usePeople, usePostMessage, useResolveTopic, useTopics,
} from "@/lib/queries";

type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean };
type Ev = NonNullable<ReturnType<typeof useEvents>["data"]>[number];
type TopicState = NonNullable<ReturnType<typeof useTopics>["data"]>[number];

/** Namn att visa. Raderat konto: "Raderad användare" (innehållet sparas, personen anonymiseras). */
function nameOf(people: Person[], id: string | null, myId: string | null | undefined, email?: string | null) {
  if (!id) return email ?? "Systemet";
  if (id === myId) return "Du";
  const p = people.find((x) => x.user_id === id);
  if (!p || p.is_erased) return "Raderad användare";
  return p.display_name ?? "Okänd";
}

const when = (iso: string) => new Date(iso).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });

/**
 * Tråden (3.B, beslut 2026-12-21): ämnen med svar i en nivå, senaste aktivitet överst.
 * Ämnen kan markeras som lösta och göras om till underärenden.
 */
export function Thread({ caseId, kind }: { caseId: string; kind: string }) {
  const me = useMe().data;
  const events = useEvents(caseId);
  const topics = useTopics(caseId);
  const people = (usePeople(caseId).data ?? []) as Person[];
  const items = buildThread<Ev, TopicState>(events.data ?? [], topics.data ?? []);
  const ctx = { caseId, kind, me, people };

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold text-zinc-700">Tråd</h2>
      <Composer caseId={caseId} people={people} myId={me} />

      {events.isError && <p className="mt-4 text-sm text-red-600">Kunde inte hämta tråden: {events.error.message}</p>}
      {events.isSuccess && items.length === 0 && (
        <p className="mt-4 text-sm text-zinc-500">Inga diskussioner än.</p>
      )}

      <ol className="mt-5 space-y-4">
        {items.map((it) =>
          it.kind === "topic" ? (
            <Topic key={it.event.id} topic={it.event} replies={it.replies} state={it.state} {...ctx} />
          ) : (
            <li key={it.event.id}><SystemLine e={it.event} {...ctx} /></li>
          ),
        )}
      </ol>
    </section>
  );
}

type Ctx = { caseId: string; kind: string; me: string | null | undefined; people: Person[] };

function Topic({ topic, replies, state, caseId, kind, me, people }: Ctx & { topic: Ev; replies: Ev[]; state: TopicState | null }) {
  const resolve = useResolveTopic(caseId);
  const [replying, setReplying] = useState(false);
  const [converting, setConverting] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const resolved = Boolean(state?.resolved_at);
  const priv = topic.visible_to_user_ids;
  const messages = replies.filter((r) => r.event_type === "message" || r.event_type === "email_in");
  const collapsed = resolved && !showResolved;

  return (
    <li className={`rounded-lg border ${priv ? "border-amber-200 bg-amber-50" : "border-zinc-200"} ${resolved ? "opacity-80" : ""}`}>
      <div className="p-3">
        <Header who={nameOf(people, topic.actor_id, me, topic.actor_email)} at={topic.created_at}>
          {resolved && <span className="rounded-full bg-green-100 px-2 py-0.5 text-green-800">✓ Löst</span>}
          {state?.converted_case_id && (
            <Link href={`/cases/${state.converted_case_id}`} className="rounded-full bg-blue-100 px-2 py-0.5 text-blue-800 hover:underline">
              → Underärende
            </Link>
          )}
        </Header>
        {priv && <p className="mb-1 text-xs text-amber-800">🔒 Privat till {priv.map((id) => nameOf(people, id, me)).join(", ")}</p>}
        <p className="whitespace-pre-wrap text-sm">{topic.content_text}</p>
      </div>

      {collapsed ? (
        <button onClick={() => setShowResolved(true)} className="w-full border-t border-zinc-100 px-3 py-2 text-left text-xs text-zinc-500 hover:bg-zinc-50">
          Visa diskussionen ({messages.length} svar)
        </button>
      ) : (
        replies.length > 0 && (
          <ol className="space-y-2 border-t border-zinc-100 py-2 pl-8 pr-3">
            {replies.map((r) =>
              r.event_type === "message" || r.event_type === "email_in" ? (
                <li key={r.id}>
                  <Header who={nameOf(people, r.actor_id, me, r.actor_email)} at={r.created_at} />
                  <p className="whitespace-pre-wrap text-sm">{r.content_text}</p>
                </li>
              ) : (
                <li key={r.id}><SystemLine e={r} caseId={caseId} kind={kind} me={me} people={people} /></li>
              ),
            )}
          </ol>
        )
      )}

      <div className="flex flex-wrap gap-3 border-t border-zinc-100 px-3 py-1.5 text-xs text-zinc-500">
        <button onClick={() => setReplying((v) => !v)} className="hover:text-zinc-900">Svara</button>
        <button
          onClick={() => resolve.mutate({ topicId: topic.id, resolved: !resolved })}
          className="hover:text-zinc-900"
        >
          {resolved ? "Öppna igen" : "Markera som löst"}
        </button>
        {!priv && !state?.converted_case_id && (
          <button onClick={() => setConverting((v) => !v)} className="hover:text-zinc-900">Gör till underärende</button>
        )}
        {resolve.isError && <span className="text-red-600">{resolve.error.message}</span>}
      </div>

      {converting && <ConvertForm caseId={caseId} topic={topic} onDone={() => setConverting(false)} />}
      {replying && (
        <div className="border-t border-zinc-100 p-3 pl-8">
          <ReplyBox caseId={caseId} topicId={topic.id} myId={me} onSent={() => setReplying(false)} />
        </div>
      )}
    </li>
  );
}

function Header({ who, at, children }: { who: string; at: string; children?: React.ReactNode }) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-zinc-500">
      <span className="flex items-baseline gap-2">
        <span className="font-semibold text-zinc-800">{who}</span>
        {children}
      </span>
      <span>{when(at)}</span>
    </div>
  );
}

/** Händelser som inte är inlägg: statusändring, löst/öppnat, omgjort, ursprung. */
function SystemLine({ e, kind, me, people }: Ctx & { e: Ev }) {
  const who = nameOf(people, e.actor_id, me);
  const meta = (e.metadata ?? {}) as Record<string, string>;
  switch (e.event_type) {
    case "status_change":
      return <p className="text-xs text-zinc-500">{who} ändrade status till <strong>{statusLabel(meta.to ?? "", kind)}</strong> · {when(e.created_at)}</p>;
    case "topic_resolved":
      return <p className="text-xs text-zinc-500">{who} markerade som löst · {when(e.created_at)}</p>;
    case "topic_reopened":
      return <p className="text-xs text-zinc-500">{who} öppnade igen · {when(e.created_at)}</p>;
    case "topic_converted":
      return (
        <p className="text-xs text-zinc-500">
          {who} gjorde om till underärendet{" "}
          <Link href={`/cases/${meta.case_id}`} className="text-blue-700 hover:underline">{meta.title}</Link> · {when(e.created_at)}
        </p>
      );
    case "topic_origin":
      return (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
          <p className="mb-1 text-xs text-blue-800">
            Från en <Link href={`/cases/${meta.source_case_id}`} className="underline">diskussion</Link> · {who} skrev {when(e.created_at)}
          </p>
          <p className="whitespace-pre-wrap text-sm">{e.content_text}</p>
        </div>
      );
    default:
      return null;
  }
}

function ConvertForm({ caseId, topic, onDone }: { caseId: string; topic: Ev; onDone: () => void }) {
  const convert = useConvertTopic(caseId);
  const [title, setTitle] = useState(topicTitleSuggestion(topic.content_text));
  function submit(e: FormEvent) {
    e.preventDefault();
    const t = normalizeCaseTitle(title);
    if (!t) return;
    convert.mutate({ topicId: topic.id, title: t }, { onSuccess: onDone });
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 border-t border-zinc-100 bg-zinc-50 p-3 text-sm">
      <label className="text-xs text-zinc-600" htmlFor={`conv-${topic.id}`}>Rubrik på underärendet:</label>
      <input
        id={`conv-${topic.id}`}
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={500}
        className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 outline-none focus:border-zinc-900"
      />
      <button type="submit" disabled={convert.isPending} className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50">
        Skapa
      </button>
      <button type="button" onClick={onDone} className="text-xs text-zinc-500">Avbryt</button>
      {convert.isError && <p className="w-full text-xs text-red-600">{convert.error.message}</p>}
    </form>
  );
}

function ReplyBox({ caseId, topicId, myId, onSent }: { caseId: string; topicId: string; myId: string | null | undefined; onSent: () => void }) {
  const post = usePostMessage(caseId, myId);
  const [text, setText] = useState("");
  function send(e?: FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    // Synligheten ärvs från ämnet i databasen.
    post.mutate({ id: crypto.randomUUID(), text: t, visibleTo: null, parentId: topicId });
    setText("");
    onSent();
  }
  return (
    <form onSubmit={send} className="flex items-end gap-2">
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
        rows={2}
        placeholder="Skriv ett svar… (Ctrl+Enter skickar)"
        className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
      />
      <button type="submit" disabled={!text.trim()} className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-40">
        Svara
      </button>
    </form>
  );
}

/** Starta en ny diskussion (ämne), eventuellt privat. */
function Composer({ caseId, people, myId }: { caseId: string; people: Person[]; myId: string | null | undefined }) {
  const post = usePostMessage(caseId, myId);
  const [text, setText] = useState("");
  const [privateMode, setPrivateMode] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const others = people.filter((p) => p.user_id !== myId && p.role && !p.is_erased);

  function send(e?: FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (privateMode && recipients.length === 0) return;
    post.mutate({ id: crypto.randomUUID(), text: t, visibleTo: privateMode ? recipients : null });
    setText("");
  }

  return (
    <form onSubmit={send} className="space-y-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
        rows={3}
        placeholder="Starta en ny diskussion… (Ctrl+Enter skickar)"
        className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-zinc-900 ${
          privateMode ? "border-amber-300 bg-amber-50" : "border-zinc-300"
        }`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1 text-zinc-600">
            <input type="checkbox" checked={privateMode} onChange={(e) => setPrivateMode(e.target.checked)} />
            🔒 Privat
          </label>
          {privateMode && others.length === 0 && (
            <span className="text-zinc-400">Det finns inga andra deltagare att skriva privat till.</span>
          )}
          {privateMode &&
            others.map((p) => (
              <label key={p.user_id} className="flex items-center gap-1 rounded-full border border-amber-300 px-2 py-0.5">
                <input
                  type="checkbox"
                  checked={recipients.includes(p.user_id)}
                  onChange={(e) =>
                    setRecipients((r) => (e.target.checked ? [...r, p.user_id] : r.filter((x) => x !== p.user_id)))
                  }
                />
                {p.display_name ?? "Okänd"}
              </label>
            ))}
        </div>
        <button
          type="submit"
          disabled={!text.trim() || (privateMode && recipients.length === 0)}
          className="rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          Skicka
        </button>
      </div>
      {post.isError && <p className="text-sm text-red-600">Inlägget kunde inte skickas: {post.error.message}</p>}
    </form>
  );
}

/** Deltagarlistan i högerkolumnen. */
export function People({ caseId }: { caseId: string }) {
  const me = useMe().data;
  const people = ((usePeople(caseId).data ?? []) as Person[]).filter((p) => p.role);
  const roleLabel: Record<string, string> = { owner: "Ägare", participant: "Deltagare", guest: "Gäst" };
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-zinc-700">Deltagare</h2>
      <ul className="space-y-1 text-sm">
        {people.map((p) => (
          <li key={p.user_id} className="flex justify-between gap-2">
            <span>{p.user_id === me ? "Du" : p.is_erased ? "Raderad användare" : p.display_name}</span>
            <span className="text-xs text-zinc-500">{roleLabel[p.role ?? ""] ?? p.role}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-zinc-400">Inbjudningar kommer i nästa steg.</p>
    </section>
  );
}

"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { statusLabel } from "@orbicase/shared";
import { useEvents, useMe, usePeople, usePostMessage } from "@/lib/queries";

type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean };

/** Namn att visa. Raderat konto: "Raderad användare" (innehållet sparas, personen anonymiseras). */
function nameOf(people: Person[], id: string | null, myId: string | null | undefined, email?: string | null) {
  if (!id) return email ?? "Systemet";
  if (id === myId) return "Du";
  const p = people.find((x) => x.user_id === id);
  if (!p || p.is_erased) return "Raderad användare";
  return p.display_name ?? "Okänd";
}

/** Tråden i ärendet (3.B): inlägg, privata inlägg (🔒) och statusändringar. */
export function Thread({ caseId, kind }: { caseId: string; kind: string }) {
  const me = useMe().data;
  const events = useEvents(caseId);
  const people = (usePeople(caseId).data ?? []) as Person[];
  const rows = events.data ?? [];

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold text-zinc-700">Tråd</h2>
      {events.isError && <p className="text-sm text-red-600">Kunde inte hämta tråden: {events.error.message}</p>}
      {events.isSuccess && rows.length === 0 && (
        <p className="mb-4 text-sm text-zinc-500">Inga inlägg än.</p>
      )}

      <ol className="mb-4 space-y-3">
        {rows.map((e) => {
          const who = nameOf(people, e.actor_id, me, e.actor_email);
          const when = new Date(e.created_at).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });

          if (e.event_type === "status_change") {
            const meta = e.metadata as { to?: string };
            return (
              <li key={e.id} className="text-xs text-zinc-500">
                {who} ändrade status till <strong>{statusLabel(meta.to ?? "", kind)}</strong> · {when}
              </li>
            );
          }

          const priv = e.visible_to_user_ids;
          return (
            <li key={e.id} className={`rounded-lg border p-3 ${priv ? "border-amber-200 bg-amber-50" : "border-zinc-200"}`}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-zinc-500">
                <span className="font-semibold text-zinc-800">{who}</span>
                <span>{when}</span>
              </div>
              {priv && (
                <p className="mb-1 text-xs text-amber-800">
                  🔒 Privat till {priv.map((id) => nameOf(people, id, me)).join(", ")}
                </p>
              )}
              <p className="whitespace-pre-wrap text-sm">{e.content_text}</p>
            </li>
          );
        })}
      </ol>

      <Composer caseId={caseId} people={people} myId={me} />
    </section>
  );
}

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

  // Cmd/Ctrl+Enter skickar (3.A).
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
  }

  return (
    <form onSubmit={send} className="space-y-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={3}
        placeholder="Skriv ett inlägg… (Ctrl+Enter skickar)"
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

"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Trans, useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { buildThread, normalizeCaseTitle, statusKey, topicTitleSuggestion } from "@orbicase/shared";
import { Avatar, Card } from "@/components/ui";
import { useErrorText, useFormat } from "@/lib/i18n";
import {
  suggestInviteRole, useCaseHelpers, useConvertTopic, useDeleteEvent, useEditEvent, useInvite, useIsOrgAdmin, useMe,
  useMyReports, usePeople, usePostMessage, usePurgeEvent, useRemoveParticipant, useReportEvent, useResolveTopic,
  usePeoplePhotos, usePersonCards, useRevisions, useSetCaseHelper, useThread, type ThreadRow, type TopicState,
} from "@/lib/queries";
import { MessageFiles } from "./thread-attachments";
import { ThreadEditor, textToDoc, useThreadDraft } from "./thread-editor";
import { RichView } from "@/components/rich-view";
import { ParticipantHours } from "@/components/case-helpers";
import { RelationBadge } from "@/components/person-picker";
import { PersonName } from "@/components/person-name";

type Person = { user_id: string; display_name: string | null; role: string | null; is_erased: boolean; avatar_path: string | null };
type Ev = ThreadRow;

/** Name to show. A deleted account: "deleted user" (the content is kept, the person is anonymized). */
function nameOf(t: TFunction, people: Person[], id: string | null, myId: string | null | undefined, email?: string | null) {
  if (!id) return email ?? t("common.system");
  if (id === myId) return t("common.you");
  const p = people.find((x) => x.user_id === id);
  if (!p || p.is_erased) return t("common.deletedUser");
  return p.display_name ?? t("common.unknown");
}

/**
 * The thread (3.B, decision 2026-12-21): topics with one level of replies, latest activity on top.
 * Topics can be marked as resolved and turned into subcases.
 */
export function Thread({ caseId, orgId }: { caseId: string; orgId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const me = useMe().data;
  const isAdmin = useIsOrgAdmin(orgId).data ?? false;
  const thread = useThread(caseId);
  const people = (usePeople(caseId).data ?? []) as Person[];
  const items = buildThread<Ev, TopicState>(thread.events, thread.topics);
  const photos = usePeoplePhotos(people);
  const ctx = { caseId, me, people, isAdmin, photos, orgId };

  return (
    <Card title={t("thread.title")} bodyClassName="bg-zinc-100">
      <Composer caseId={caseId} people={people} myId={me} />

      {thread.isError && <p className="mt-4 text-sm text-red-600">{t("thread.loadFailed", { detail: errorText(thread.error) })}</p>}
      {thread.isSuccess && items.length === 0 && (
        <p className="mt-4 text-sm text-zinc-500">{t("thread.empty")}</p>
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

      {thread.hasNextPage && (
        <button
          onClick={() => void thread.fetchNextPage()}
          disabled={thread.isFetchingNextPage}
          className="mt-4 w-full rounded-lg border border-zinc-300 bg-white py-2 text-sm text-zinc-600 shadow-sm hover:text-zinc-900 disabled:opacity-60"
        >
          {thread.isFetchingNextPage ? t("common.loading") : t("thread.showOlder")}
        </button>
      )}
    </Card>
  );
}

type Ctx = { caseId: string; orgId: string; photos: Record<string, string>; me: string | null | undefined; people: Person[]; isAdmin: boolean };

function Topic({ topic, replies, state, ...ctx }: Ctx & { topic: Ev; replies: Ev[]; state: TopicState | null }) {
  const { caseId, me, people, photos, orgId } = ctx;
  const { t } = useTranslation();
  const errorText = useErrorText();
  const resolve = useResolveTopic(caseId);
  const [replying, setReplying] = useState(false);
  const [converting, setConverting] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const resolved = Boolean(state?.resolved_at);
  const priv = topic.visible_to_user_ids;
  const messages = replies.filter((r) => r.event_type === "message" || r.event_type === "email_in");
  const collapsed = resolved && !showResolved;

  return (
    <li className={`overflow-hidden rounded-lg border shadow-sm ${priv ? "border-amber-300 bg-amber-50" : "border-zinc-300 bg-white"} ${resolved ? "opacity-80" : ""}`}>
      <div className="p-3">
        <Header who={nameOf(t, people, topic.actor_id, me, topic.actor_email)} id={topic.actor_id} org={orgId} photo={photos[topic.actor_id ?? ""]} at={topic.created_at}>
          {(topic.metadata as { team?: boolean } | null)?.team && (
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800">{t("thread.fromTeam")}</span>
          )}
          {resolved && <span className="rounded-full bg-green-100 px-2 py-0.5 text-green-800">{t("thread.resolvedBadge")}</span>}
          {state?.converted_case_id && (
            <Link href={`/cases/${state.converted_case_id}`} className="rounded-full bg-blue-100 px-2 py-0.5 text-blue-800 hover:underline">
              {t("thread.subcaseBadge")}
            </Link>
          )}
        </Header>
        {priv && <p className="mb-1 text-xs text-amber-800">{t("thread.privateTo", { names: priv.map((id) => nameOf(t, people, id, me)).join(", ") })}</p>}
        <Message e={topic} {...ctx} />
      </div>

      {collapsed ? (
        <button onClick={() => setShowResolved(true)} className="w-full border-t border-zinc-200 bg-zinc-50 px-3 py-2 text-left text-xs text-zinc-500 hover:bg-zinc-100">
          {t("thread.showDiscussion", { count: messages.length })}
        </button>
      ) : (
        replies.length > 0 && (
          <ol className="space-y-3 border-t border-zinc-200 bg-zinc-50 py-3 pl-6 pr-3">
            {replies.map((r) =>
              r.event_type === "message" || r.event_type === "email_in" ? (
                <li key={r.id} className="border-l-2 border-zinc-300 pl-3">
                  <Header who={nameOf(t, people, r.actor_id, me, r.actor_email)} id={r.actor_id} org={orgId} photo={photos[r.actor_id ?? ""]} at={r.created_at} />
                  <Message e={r} {...ctx} />
                </li>
              ) : (
                <li key={r.id}><SystemLine e={r} {...ctx} /></li>
              ),
            )}
          </ol>
        )
      )}

      <div className="flex flex-wrap gap-3 border-t border-zinc-200 px-3 py-1.5 text-xs text-zinc-500">
        <button onClick={() => setReplying((v) => !v)} className="hover:text-zinc-900">{t("thread.reply")}</button>
        <button
          onClick={() => resolve.mutate({ topicId: topic.id, resolved: !resolved })}
          className="hover:text-zinc-900"
        >
          {resolved ? t("thread.reopen") : t("thread.resolve")}
        </button>
        {!priv && !state?.converted_case_id && !topic.deleted_at && (
          <button onClick={() => setConverting((v) => !v)} className="hover:text-zinc-900">{t("thread.convert")}</button>
        )}
        {resolve.isError && <span className="text-red-600">{errorText(resolve.error)}</span>}
      </div>

      {converting && <ConvertForm caseId={caseId} topic={topic} onDone={() => setConverting(false)} />}
      {replying && (
        <div className="border-t border-zinc-200 bg-zinc-50 p-3 pl-6">
          <ReplyBox caseId={caseId} topicId={topic.id} myId={me} onSent={() => setReplying(false)} />
        </div>
      )}
    </li>
  );
}

function Header({ who, id, org, photo, at, children }: { who: string; id?: string | null; org?: string; photo?: string; at: string; children?: React.ReactNode }) {
  const format = useFormat();
  return (
    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-zinc-500">
      <span className="flex items-center gap-2">
        <PersonName id={id} org={org} className="flex items-center gap-2">
          <Avatar name={who} src={photo} />
          <span className="font-semibold text-zinc-800">{who}</span>
        </PersonName>
        {children}
      </span>
      <span>{format.dateTime(at)}</span>
    </div>
  );
}

/**
 * A post (topic or reply) with edit/delete (3.B, decision 2026-12-21).
 * The author edits and deletes their own; an admin can delete others' and purge.
 * "(edited)" shows the earlier versions one may see.
 */
function Message({ e, caseId, me, people, isAdmin }: Ctx & { e: Ev }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const del = useDeleteEvent(caseId);
  const report = useReportEvent(caseId);
  const reported = useMyReports(caseId, me).data?.has(e.id) ?? false;
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const mine = e.actor_id === me;
  const deleted = Boolean(e.deleted_at);
  const canDelete = !deleted && (mine || isAdmin) && (e.event_type === "message" || e.event_type === "email_in");

  function remove() {
    if (window.confirm(mine ? t("thread.confirmDeleteOwn") : t("thread.confirmDeleteOther"))) {
      del.mutate({ eventId: e.id });
    }
  }

  function reportIt() {
    const reason = window.prompt(t("thread.reportPrompt"));
    if (reason && reason.trim()) report.mutate({ eventId: e.id, reason: reason.trim() });
  }
  const canReport = !mine && !deleted && Boolean(me) && (e.event_type === "message" || e.event_type === "email_in");

  return (
    <div>
      {deleted ? (
        <p className="text-sm italic text-zinc-400">{t("thread.deletedBy", { name: nameOf(t, people, e.deleted_by, me) })}</p>
      ) : editing ? (
        <EditPost e={e} caseId={caseId} onDone={() => setEditing(false)} />
      ) : e.content_json ? (
        <RichView doc={e.content_json} />
      ) : (
        e.content_text && <p className="whitespace-pre-wrap text-sm">{e.content_text}</p>
      )}
      {!deleted && <MessageFiles caseId={caseId} eventId={e.id} doc={e.content_json} />}

      <div className="mt-0.5 flex flex-wrap gap-3 text-xs text-zinc-400">
        {(e.edited_at || deleted) && (
          <button onClick={() => setShowHistory((v) => !v)} className="hover:text-zinc-700">
            {deleted ? t("thread.showHistory") : t("thread.edited")}
          </button>
        )}
        {mine && !deleted && !editing && (
          <button onClick={() => setEditing(true)} className="hover:text-zinc-700">
            {t("thread.edit")}
          </button>
        )}
        {canDelete && !editing && <button onClick={remove} className="hover:text-red-600">{t("thread.delete")}</button>}
        {canReport && (reported
          ? <span className="text-amber-600">{t("thread.reported")}</span>
          : <button onClick={reportIt} className="hover:text-amber-600">{t("thread.report")}</button>)}
        {(del.isError || report.isError) && (
          <span className="text-red-600">{errorText(del.error ?? report.error)}</span>
        )}
      </div>

      {showHistory && <History eventId={e.id} caseId={caseId} isAdmin={isAdmin} />}
    </div>
  );
}

/** Edit my post in the same editor; new images are linked to the post. */
function EditPost({ e, caseId, onDone }: { e: Ev; caseId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const edit = useEditEvent(caseId);
  const d = useThreadDraft(caseId, {
    placeholder: "", autofocus: true, initial: e.content_json ?? textToDoc(e.content_text ?? ""),
    onSubmit: () => save(), onEscape: onDone,
  });
  function save(ev?: FormEvent) {
    ev?.preventDefault();
    if (d.busy) return;
    const v = d.collect();
    edit.mutate({ eventId: e.id, text: v.text, json: v.json, files: v.files }, { onSuccess: onDone });
  }
  return (
    <form onSubmit={save}>
      <ThreadEditor d={d}>
        <span className="flex items-center gap-2">
          {edit.isError && <span className="text-red-600">{errorText(edit.error)}</span>}
          <button type="button" onClick={onDone} className="text-zinc-500">{t("common.cancel")}</button>
          <button type="submit" disabled={d.busy} className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-40">{t("common.save")}</button>
        </span>
      </ThreadEditor>
    </form>
  );
}

function History({ eventId, caseId, isAdmin }: { eventId: string; caseId: string; isAdmin: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const revs = useRevisions(eventId, true);
  const purge = usePurgeEvent(caseId);
  const rows = revs.data ?? [];

  function purgeNow() {
    const reason = window.prompt(t("thread.purgePrompt"));
    if (reason !== null) purge.mutate({ eventId, reason });
  }

  return (
    <div className="mt-2 rounded-md border border-zinc-200 bg-zinc-50 p-2 text-xs">
      {revs.isSuccess && rows.length === 0 && (
        <p className="text-zinc-500">{t("thread.historyHidden")}</p>
      )}
      <ol className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <p className="text-zinc-500">
              {t(r.change === "delete" ? "thread.versionDeleted" : "thread.versionEdited", {
                written: format.dateTime(r.version_written_at),
                replaced: format.dateTime(r.replaced_at),
              })}
            </p>
            <p className="whitespace-pre-wrap text-zinc-700">{r.content_text}</p>
          </li>
        ))}
      </ol>
      {isAdmin && (
        <button onClick={purgeNow} className="mt-2 text-red-600 hover:underline">{t("thread.purge")}</button>
      )}
      {purge.isError && <p className="mt-1 text-red-600">{errorText(purge.error)}</p>}
    </div>
  );
}

/** Events that are not posts: status change, resolved/reopened, converted, origin. */
function SystemLine({ e, me, people }: Ctx & { e: Ev }) {
  const { t } = useTranslation();
  const format = useFormat();
  const who = nameOf(t, people, e.actor_id, me);
  const meta = (e.metadata ?? {}) as Record<string, string>;
  const at = format.dateTime(e.created_at);
  switch (e.event_type) {
    case "status_change":
      return (
        <p className="text-xs text-zinc-500">
          <Trans i18nKey="thread.statusChanged" values={{ who, status: t(statusKey(meta.to ?? "")), when: at }} components={{ b: <strong /> }} />
        </p>
      );
    case "topic_resolved":
      return <p className="text-xs text-zinc-500">{t("thread.topicResolved", { who, when: at })}</p>;
    case "topic_reopened":
      return <p className="text-xs text-zinc-500">{t("thread.topicReopened", { who, when: at })}</p>;
    case "topic_converted":
      return (
        <p className="text-xs text-zinc-500">
          <Trans
            i18nKey="thread.topicConverted"
            values={{ who, title: meta.title, when: at }}
            components={{ link: <Link href={`/cases/${meta.case_id}`} className="text-blue-700 hover:underline" /> }}
          />
        </p>
      );
    case "topic_origin":
      return (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
          <p className="mb-1 text-xs text-blue-800">
            <Trans
              i18nKey="thread.topicOrigin"
              values={{ who, when: at }}
              components={{ link: <Link href={`/cases/${meta.source_case_id}`} className="underline" /> }}
            />
          </p>
          <p className="whitespace-pre-wrap text-sm">{e.content_text}</p>
        </div>
      );
    case "planning_update": {
      // Who changed what from team planning (0036): stored as ids and dates, written here.
      const ch = (e.metadata ?? {}) as {
        due_date?: { from: string | null; to: string }; assignee?: { from: string | null; to: string };
        remaining?: { from: number | null; to: number };
      };
      const name = (id: string | null) => (id ? nameOf(t, people, id, me) : t("case.noAssignee"));
      const changes = [
        ch.due_date && t("thread.changeDue", { from: ch.due_date.from ? format.date(ch.due_date.from) : "–", to: format.date(ch.due_date.to) }),
        ch.assignee && t("thread.changeAssignee", { from: name(ch.assignee.from), to: name(ch.assignee.to) }),
        ch.remaining && t("thread.changeRemaining", { from: format.hours(ch.remaining.from ?? 0), to: format.hours(ch.remaining.to) }),
      ].filter(Boolean).join(", ");
      return <p className="text-xs text-zinc-500">{t("thread.planningUpdate", { who, changes, when: at })}</p>;
    }
    case "handover": {
      // Handed over when someone left the organization (0057).
      const h = (e.metadata ?? {}) as { from?: string; to?: string; assignee?: boolean; owner?: boolean };
      const what = [h.assignee && t("thread.handoverAssignee"), h.owner && t("thread.handoverOwner")].filter(Boolean).join(" · ");
      return (
        <p className="text-xs text-zinc-500">
          {t("thread.handover", { who, from: nameOf(t, people, h.from ?? null, me), to: nameOf(t, people, h.to ?? null, me), what, when: at })}
        </p>
      );
    }
    case "team_created":
      return <p className="text-xs text-zinc-500">{t("thread.teamCreated", { who, when: at })}</p>;
    case "helper_changed": {
      const h = (e.metadata ?? {}) as { user_id?: string; from?: number | null; to?: number | null; team?: boolean };
      const key = h.to == null ? "thread.helperRemoved" : h.from == null ? "thread.helperAdded" : "thread.helperChanged";
      return (
        <p className="text-xs text-zinc-500">
          {t(key, {
            who, when: at, name: nameOf(t, people, h.user_id ?? null, me),
            from: format.hours(h.from ?? 0), to: format.hours(h.to ?? 0), via: h.team ? t("thread.viaTeam") : "",
          })}
        </p>
      );
    }
    case "file_added":
    case "file_removed":
      return (
        <p className="text-xs text-zinc-500">
          {t(e.event_type === "file_added" ? "thread.fileAdded" : "thread.fileRemoved", { who, name: meta.name ?? "", when: at })}
        </p>
      );
    case "participant_added":
    case "participant_removed": {
      const name = meta.user_id === me ? t("common.youObject") : nameOf(t, people, meta.user_id ?? null, me);
      const role = isRole(meta.role) ? t(`roles.${meta.role}`).toLowerCase() : "";
      return (
        <p className="text-xs text-zinc-500">
          {e.event_type === "participant_added"
            ? t("thread.participantAdded", { who, name, role, when: at })
            : t("thread.participantRemoved", { who, name, when: at })}
        </p>
      );
    }
    default:
      return null;
  }
}

const isRole = (r: unknown): r is "owner" | "participant" | "guest" =>
  r === "owner" || r === "participant" || r === "guest";

function ConvertForm({ caseId, topic, onDone }: { caseId: string; topic: Ev; onDone: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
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
      <label className="text-xs text-zinc-600" htmlFor={`conv-${topic.id}`}>{t("thread.convertTitle")}</label>
      <input
        id={`conv-${topic.id}`}
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={500}
        className="min-w-0 flex-1 rounded-md border border-zinc-300 px-2 py-1 outline-none focus:border-zinc-900"
      />
      <button type="submit" disabled={convert.isPending} className="rounded-md bg-zinc-900 px-3 py-1 text-white disabled:opacity-50">
        {t("common.create")}
      </button>
      <button type="button" onClick={onDone} className="text-xs text-zinc-500">{t("common.cancel")}</button>
      {convert.isError && <p className="w-full text-xs text-red-600">{errorText(convert.error)}</p>}
    </form>
  );
}

function ReplyBox({ caseId, topicId, myId, onSent }: { caseId: string; topicId: string; myId: string | null | undefined; onSent: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const post = usePostMessage(caseId, myId);
  const d = useThreadDraft(caseId, { placeholder: t("thread.replyPlaceholder"), autofocus: true, onSubmit: () => send(), onEscape: onSent });
  const canSend = d.hasContent && !d.busy;
  function send(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    const v = d.collect();
    // The visibility is inherited from the topic in the database.
    post.mutate({ id: crypto.randomUUID(), ...v, visibleTo: null, parentId: topicId });
    d.reset();
    onSent();
  }
  return (
    <form onSubmit={send}>
      <ThreadEditor d={d}>
        <button type="submit" disabled={!canSend} className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm text-white disabled:opacity-40">
          {d.busy ? t("thread.waitForUpload") : t("thread.reply")}
        </button>
      </ThreadEditor>
      {post.isError && <p className="mt-1 text-sm text-red-600">{t("thread.sendFailed", { detail: errorText(post.error) })}</p>}
    </form>
  );
}

/** Start a new discussion (topic), optionally private. */
function Composer({ caseId, people, myId }: { caseId: string; people: Person[]; myId: string | null | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const post = usePostMessage(caseId, myId);
  const d = useThreadDraft(caseId, { placeholder: t("thread.newTopicPlaceholder"), onSubmit: () => send() });
  const [privateMode, setPrivateMode] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const others = people.filter((p) => p.user_id !== myId && p.role && !p.is_erased);
  const canSend = d.hasContent && !d.busy && !(privateMode && recipients.length === 0);

  function send(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    post.mutate({ id: crypto.randomUUID(), ...d.collect(), visibleTo: privateMode ? recipients : null });
    d.reset();
  }

  return (
    <form onSubmit={send} className="space-y-2">
      <ThreadEditor d={d} tone={privateMode ? "private" : "plain"}>
        <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-zinc-600">
              <input type="checkbox" checked={privateMode} onChange={(e) => setPrivateMode(e.target.checked)} />
              {t("thread.private")}
            </label>
            {privateMode && others.length === 0 && (
              <span className="text-zinc-400">{t("thread.noOthers")}</span>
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
                  {p.display_name ?? t("common.unknown")}
                </label>
              ))}
          </div>
          <button
            type="submit"
            disabled={!canSend}
            className="rounded-lg bg-zinc-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            {d.busy ? t("thread.waitForUpload") : t("thread.send")}
          </button>
        </div>
      </ThreadEditor>
      {post.isError && <p className="text-sm text-red-600">{t("thread.sendFailed", { detail: errorText(post.error) })}</p>}
    </form>
  );
}

/**
 * The people on the case, with their hours on the right (decision 2026-12-26): a participant's
 * hours are what they help with, taken from the assignee's share (0037); the assignee's row shows
 * that share. Owners first, then those with time, then the rest.
 */
export function People({ caseId, orgId, remaining, assigneeId }: { caseId: string; orgId: string; remaining: number | null; assigneeId: string | null }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const format = useFormat();
  const me = useMe().data;
  const helpers = useCaseHelpers(caseId).data ?? [];
  const setHelper = useSetCaseHelper(caseId);
  const all = ((usePeople(caseId).data ?? []) as Person[]).filter((p) => p.role);
  const photos = usePeoplePhotos(all);
  const cards = usePersonCards(orgId, all.map((p) => p.user_id)).data ?? {};
  const iAmOwner = all.some((p) => p.user_id === me && p.role === "owner");
  const canSetHours = all.some((p) => p.user_id === me && (p.role === "owner" || p.role === "participant"));
  const remove = useRemoveParticipant(caseId);
  const minutesOf = (id: string) => helpers.find((h) => h.user_id === id)?.minutes ?? 0;
  const given = helpers.reduce((s, h) => s + h.minutes, 0);
  const share = Math.max((remaining ?? 0) - given, 0);
  const showHours = (remaining ?? 0) > 0 || helpers.length > 0;
  const rank = (p: Person) => (p.role === "owner" ? 0 : p.user_id === assigneeId || minutesOf(p.user_id) > 0 ? 1 : 2);
  const people = all.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
  return (
    <Card title={t("people.title")} meta={people.length > 0 ? `(${people.length})` : null}>
      {showHours && <p className="-mt-1 mb-1 text-right text-[11px] text-zinc-400">{t("people.hours")}</p>}
      <ul className="space-y-1.5 text-sm">
        {people.map((p) => {
          const name = p.user_id === me ? t("common.you") : p.is_erased ? t("common.deletedUser") : (p.display_name ?? t("common.unknown"));
          return (
            <li key={p.user_id} className="group flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2"><PersonName id={p.is_erased ? null : p.user_id} org={orgId} className="flex min-w-0 items-center gap-2"><Avatar name={name} src={photos[p.user_id]} /><span className="truncate">{name}</span></PersonName><RelationBadge relation={cards[p.user_id]?.relation} /></span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-500">
                {iAmOwner && p.role !== "owner" && (
                  <button
                    onClick={() => { if (confirm(t("people.confirmRemove", { name }))) remove.mutate(p.user_id); }}
                    className="text-zinc-400 opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                  >
                    {t("people.remove")}
                  </button>
                )}
                {isRole(p.role) ? t(`roles.${p.role}`) : (p.role ?? "")}
                {showHours && (
                  p.user_id === assigneeId ? (
                    <span className="w-12 text-right tabular-nums text-zinc-500" title={t("people.assigneeShare")}>{format.hours(share)}</span>
                  ) : canSetHours && p.role !== "guest" && !p.is_erased ? (
                    <ParticipantHours key={minutesOf(p.user_id)} minutes={minutesOf(p.user_id)} label={t("people.hoursOf", { name })}
                      onSave={(m) => setHelper.mutate({ user: p.user_id, minutes: m })} />
                  ) : (
                    <span className="w-12 text-right tabular-nums">{minutesOf(p.user_id) ? format.hours(minutesOf(p.user_id)) : ""}</span>
                  )
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {remove.isError && <p className="mt-1 text-xs text-red-600">{errorText(remove.error)}</p>}
      {setHelper.isError && <p className="mt-1 text-xs text-red-600">{errorText(setHelper.error)}</p>}
      {iAmOwner && <InviteForm caseId={caseId} />}
    </Card>
  );
}

/** Invite by email (owners only). The role is suggested once the address is entered. */
function InviteForm({ caseId }: { caseId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const invite = useInvite(caseId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"participant" | "guest">("guest");
  const [roleTouched, setRoleTouched] = useState(false);
  const [done, setDone] = useState<{ email: string; created: boolean } | null>(null);

  async function suggest() {
    if (roleTouched || !email.includes("@")) return;
    try {
      setRole(await suggestInviteRole(caseId, email));
    } catch {
      // A suggestion only – the invitation itself reports real errors.
    }
  }

  function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    const address = email.trim();
    if (!address) return;
    setDone(null);
    invite.mutate(
      { email: address, role },
      {
        onSuccess: (r) => {
          setDone({ email: address.toLowerCase(), created: r.created });
          setEmail("");
          setRole("guest");
          setRoleTouched(false);
        },
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-3 space-y-2 border-t border-zinc-200 pt-3">
      <input
        type="email"
        value={email}
        onChange={(e) => { setEmail(e.target.value); setDone(null); }}
        onBlur={suggest}
        placeholder={t("people.emailPlaceholder")}
        className="w-full rounded-md border border-zinc-300 px-2 py-1 text-sm outline-none focus:border-zinc-900"
      />
      <div className="flex items-center gap-2">
        <select
          value={role}
          onChange={(e) => { setRole(e.target.value === "participant" ? "participant" : "guest"); setRoleTouched(true); }}
          aria-label={t("people.role")}
          className="rounded-md border border-zinc-300 px-2 py-1 text-sm"
        >
          <option value="participant">{t("roles.participant")}</option>
          <option value="guest">{t("roles.guest")}</option>
        </select>
        <button
          type="submit"
          disabled={invite.isPending || !email.trim()}
          className="rounded-md bg-zinc-900 px-3 py-1 text-sm text-white disabled:opacity-40"
        >
          {invite.isPending ? t("people.inviting") : t("people.invite")}
        </button>
      </div>
      {role === "guest" && <p className="text-xs text-zinc-400">{t("people.guestHint")}</p>}
      {invite.isError && <p className="text-xs text-red-600">{errorText(invite.error)}</p>}
      {done && (
        <p className="text-xs text-green-700">
          {done.created ? t("people.invitedNewAccount", { email: done.email }) : t("people.invited", { email: done.email })}
        </p>
      )}
    </form>
  );
}

"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { canSearch, type Database, type InboxItem, type InboxSort, type Json } from "@orbicase/shared";
import { getSupabase } from "./supabase/client";

export type InboxTab = "inbox" | "done";
export const inboxKey = (view: InboxTab, sort?: InboxSort, scope?: InboxScope) =>
  (sort ? ["inbox", view, sort, scope] : ["inbox", view]) as readonly unknown[];
/** mine = cases I am responsible for: I am the assignee, or nobody is and I own it (a new case). */
export type InboxScope = "mine" | "all";
export const caseKey = (id: string) => ["case", id] as const;

export const INBOX_PAGE = 100;
type InboxPages = InfiniteData<InboxItem[], number>;

/**
 * The inbox: reads only user_inbox_items (JOIN-free, section 3.A). "done" = what I pressed E on.
 * Sorted and paged by the database (indexes idx_inbox_due / idx_inbox_activity), 100 rows a page,
 * so nothing is left out however many cases one has. The order matches inboxList() in shared.
 */
export function useInbox(view: InboxTab, sort: InboxSort, scope: InboxScope, me: string | null | undefined) {
  const q = useInfiniteQuery({
    queryKey: inboxKey(view, sort, scope),
    enabled: scope === "all" || Boolean(me),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let query = getSupabase().from("user_inbox_items").select("*").eq("inbox_state", view);
      if (scope === "mine") query = query.or(`assignee_id.eq.${me},my_remaining_minutes.gt.0,mentioned.eq.true,and(assignee_id.is.null,my_role.eq.owner)`);
      query = sort === "due"
        ? query.order("due_date", { ascending: true, nullsFirst: false }).order("last_activity_at", { ascending: false })
        : query.order("last_activity_at", { ascending: false });
      const { data, error } = await query.order("case_id").range(pageParam, pageParam + INBOX_PAGE - 1);
      if (error) throw error;
      return data;
    },
    getNextPageParam: (last, all) => (last.length < INBOX_PAGE ? undefined : all.length * INBOX_PAGE),
  });
  // Pages are read by offset: a row that moved between two page reads could show twice – keep the first.
  const seen = new Set<string>();
  const rows = (q.data?.pages ?? []).flat().filter((r) => {
    const k = `${r.case_origin}:${r.case_id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { ...q, rows };
}

/** Change the cached inbox pages of one tab (all sort orders) – for optimistic updates. */
function editInbox(qc: QueryClient, view: InboxTab, fn: (rows: InboxItem[], page: number) => InboxItem[]) {
  qc.setQueriesData<InboxPages>({ queryKey: inboxKey(view) }, (old) => old && { ...old, pages: old.pages.map(fn) });
}
function snapshotInbox(qc: QueryClient) {
  return qc.getQueriesData<InboxPages>({ queryKey: ["inbox"] });
}
function restoreInbox(qc: QueryClient, snap: ReturnType<typeof snapshotInbox>) {
  for (const [key, data] of snap) qc.setQueryData(key, data);
}

type NewCase = { id: string; title: string; org?: { id: string; name: string | null } | null; due?: string | null; minutes?: number | null;
  /** The responsible person: the creator by default (decision 2026-12-27). */
  assignee?: string | null };

/** Title + Enter → new case. The row shows at once (optimistic) and is replaced when the database answers. */
export function useCreateCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, title, org, due, minutes, assignee }: NewCase) => {
      // No INSERT … RETURNING: the client picks the id and reads afterwards (see the policy on cases).
      // Deadline and time left left out = the defaults (0047).
      const { error } = await getSupabase().from("cases").insert({
        id, title, ...(org ? { owner_org_id: org.id } : {}),
        ...(due ? { due_date: due } : {}), ...(minutes != null ? { remaining_minutes: minutes } : {}),
        ...(assignee ? { assignee_id: assignee } : {}),
      });
      if (error) throw error;
    },
    onMutate: async ({ id, title, org, due, minutes, assignee }) => {
      await qc.cancelQueries({ queryKey: inboxKey("inbox") });
      const previous = snapshotInbox(qc);
      const optimistic: InboxItem = {
        user_id: "", case_origin: "", case_id: id, identity_id: null, identity_type: "personal",
        my_role: "owner", owner_org_id: org?.id ?? "", org_name: org?.name ?? null, case_title: title, case_kind: "case",
        case_status: "open", parent_case_id: null, assignee_id: assignee ?? null, due_date: due ?? null, priority: null,
        nearest_project_id: null, project_path: null, subtree_total: 0, subtree_done: 0,
        subtree_waiting: 0, subtree_overdue: 0, subtree_next_due: null, my_remaining_minutes: minutes ?? 0,
        last_message_preview: null, inbox_state: "inbox", is_unread: false, snoozed_until: null, mentioned: false,
        last_activity_at: new Date().toISOString(), root_case_id: id, root_title: title, path_titles: [], path_ids: [],
      };
      // Shown at the top until the database answers; then it takes its place in the sort order.
      editInbox(qc, "inbox", (rows, page) => (page === 0 ? [optimistic, ...rows] : rows));
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx) restoreInbox(qc, ctx.previous);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: inboxKey("inbox") });
      void qc.invalidateQueries({ queryKey: ["myCaseOrgs"] });
    },
  });
}

/** Change my state for a row (E = done, read/unread). Affects only me. */
export function useUpdateInboxItem() {
  const qc = useQueryClient();
  return useMutation({
    // case_origin may be omitted for cases in this system (case_id is a uuid).
    mutationFn: async (v: { case_origin?: string; case_id: string; inbox_state?: "inbox" | "done"; is_unread?: boolean }) => {
      const { case_origin, case_id, ...patch } = v;
      let q = getSupabase().from("user_inbox_items").update(patch).eq("case_id", case_id);
      if (case_origin) q = q.eq("case_origin", case_origin);
      const { error } = await q;
      if (error) throw error;
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["inbox"] });
      const previous = snapshotInbox(qc);
      for (const view of ["inbox", "done"] as const) {
        editInbox(qc, view, (rows) =>
          rows.map((r) => (r.case_id === v.case_id ? { ...r, ...v } : r)).filter((r) => r.inbox_state === view));
      }
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx) restoreInbox(qc, ctx.previous);
    },
    onSettled: (_d, _e, v) => {
      if (v.inbox_state) qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

/** Every column of a case except the stored search text (0029), which the app never needs. */
// One literal, so that supabase-js can type the result.
const CASE_COLUMNS = "id, owner_org_id, parent_case_id, root_case_id, ancestor_ids, depth, kind, title, description_json, status, assignee_id, due_date, start_date, remaining_minutes, priority, access_mode, child_access_default, created_by, created_at, updated_at, closed_at, custom_fields";

export function useCase(id: string) {
  return useQuery({
    queryKey: caseKey(id),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("cases").select(CASE_COLUMNS).eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export const subcasesKey = (id: string) => ["subcases", id] as const;

/** The whole subtree I have access to (all levels, inherited access too), in creation order. */
export function useSubcases(parentId: string) {
  return useQuery({
    queryKey: subcasesKey(parentId),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("cases")
        .select("id, parent_case_id, ancestor_ids, title, kind, status, assignee_id, due_date, remaining_minutes, access_mode, created_at")
        .contains("ancestor_ids", [parentId])
        .order("created_at", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return data;
    },
  });
}

/** Names of the subcases' assignees (only subcases I have access to). */
export function useSubcaseAssignees(parentId: string) {
  return useQuery({
    queryKey: [...subcasesKey(parentId), "assignees"],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("subcase_assignees", { p_case: parentId });
      if (error) throw error;
      return new Map(data.map((r) => [r.case_id, r]));
    },
  });
}

/** The path above the case. Cases without access are shown by title only. */
export function useBreadcrumb(id: string) {
  return useQuery({
    queryKey: ["breadcrumb", id],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("case_breadcrumb", { p_case_id: id });
      if (error) throw error;
      return data;
    },
  });
}

/** Subcase: title + Enter. Shows at once in the list. rootId = the case whose tree is shown. */
export function useCreateSubcase(rootId: string, parentId: string, parentAncestors: string[]) {
  const qc = useQueryClient();
  type Sub = NonNullable<ReturnType<typeof useSubcases>["data"]>[number];
  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const { error } = await getSupabase().from("cases").insert({ id, parent_case_id: parentId, title });
      if (error) throw error;
    },
    onMutate: async ({ id, title }) => {
      await qc.cancelQueries({ queryKey: subcasesKey(rootId) });
      const previous = qc.getQueryData<Sub[]>(subcasesKey(rootId));
      const optimistic: Sub = {
        id, parent_case_id: parentId, ancestor_ids: [...parentAncestors, parentId], title, kind: "case",
        status: "open", assignee_id: null, due_date: null, remaining_minutes: null, access_mode: "inherit", created_at: new Date().toISOString(),
      };
      qc.setQueryData<Sub[]>(subcasesKey(rootId), (old) => [...(old ?? []), optimistic]);
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(subcasesKey(rootId), ctx.previous);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["subcases"] });
      qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

/** Change fields on the case (e.g. status). */
/** Fields the case view edits (the database checks permissions and fills defaults, 0016). */
export type CasePatch = Partial<Pick<
  Database["public"]["Tables"]["cases"]["Update"],
  "status" | "title" | "assignee_id" | "due_date" | "start_date" | "remaining_minutes" | "priority" | "description_json"
>> & { status?: "open" | "waiting" | "resolved" | "closed" };

export function useUpdateCase(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: CasePatch) => {
      // RLS turns a forbidden update into "0 rows" – report it instead of pretending it saved.
      const { data, error } = await getSupabase().from("cases").update(patch).eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw Object.assign(new Error("forbidden"), { code: "42501" });
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: caseKey(id) });
      qc.invalidateQueries({ queryKey: eventsKey(id) });
      qc.invalidateQueries({ queryKey: ["subcases"] });
      qc.invalidateQueries({ queryKey: ["inbox"] });
      qc.invalidateQueries({ queryKey: ["people", id] });
      refreshPlanning(qc, "soon");
      qc.invalidateQueries({ queryKey: ["helpers", id] });
    },
  });
}

/** The signed-in user's id (from the session in the browser). */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const { data } = await getSupabase().auth.getSession();
      return data.session?.user.id ?? null;
    },
    staleTime: Infinity,
  });
}

export const eventsKey = (caseId: string) => ["events", caseId] as const;

/** The thread: events I may see (RLS hides private posts to others). */
export const THREAD_PAGE = 20;
/** A row from thread_page. The generated type says every column is set; replies have no item_at etc. */
export type ThreadRow = {
  id: string; parent_event_id: string | null; actor_id: string | null; actor_email: string | null;
  event_type: string; visible_to_user_ids: string[] | null; content_text: string | null; content_json: Json | null;
  metadata: Json; created_at: string; edited_at: string | null; deleted_at: string | null; deleted_by: string | null;
  /** Set on the page's items (topics and other top-level events), null on replies. */
  item_at: string | null; reply_count: number | null;
  resolved_at: string | null; resolved_by: string | null; converted_case_id: string | null;
};
/** A topic's summary (reply count, resolved, turned into a subcase) – from the page's topic rows. */
export type TopicState = {
  topic_event_id: string; reply_count: number; last_activity_at: string;
  resolved_at: string | null; resolved_by: string | null; converted_case_id: string | null;
};
type ThreadPages = InfiniteData<ThreadRow[], { at: string; id: string } | null>;

/**
 * The thread, one page at a time (thread_page): 20 topics or other events with latest activity,
 * each with all its replies. Older ones are fetched on request. RLS decides what is seen.
 */
export function useThread(caseId: string) {
  const q = useInfiniteQuery({
    queryKey: eventsKey(caseId),
    initialPageParam: null as { at: string; id: string } | null,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await getSupabase().rpc("thread_page", {
        p_case: caseId, p_limit: THREAD_PAGE,
        ...(pageParam ? { p_before_at: pageParam.at, p_before_id: pageParam.id } : {}),
      });
      if (error) throw error;
      return data as ThreadRow[];
    },
    getNextPageParam: (last) => {
      const roots = last.filter((r) => r.item_at).sort((x, y) => (y.item_at! + y.id).localeCompare(x.item_at! + x.id));
      if (roots.length < THREAD_PAGE) return undefined;
      const end = roots[roots.length - 1];
      return { at: end.item_at!, id: end.id };
    },
  });
  // A topic that moved between two page reads may come twice – keep the newest copy.
  const byId = new Map<string, ThreadRow>();
  for (const page of q.data?.pages ?? []) for (const r of page) if (!byId.has(r.id)) byId.set(r.id, r);
  const events = [...byId.values()];
  const topics: TopicState[] = events
    .filter((r) => r.item_at && r.reply_count != null)
    .map((r) => ({
      topic_event_id: r.id, reply_count: r.reply_count ?? 0, last_activity_at: r.item_at!,
      resolved_at: r.resolved_at, resolved_by: r.resolved_by, converted_case_id: r.converted_case_id,
    }));
  return { ...q, events, topics };
}

/** The people in the case with names. A deleted account → is_erased (shown as "deleted user"). */
export function usePeople(caseId: string) {
  return useQuery({
    queryKey: ["people", caseId],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("case_people", { p_case_id: caseId });
      if (error) throw error;
      return data;
    },
  });
}

/** Send a post. Shows at once in the thread (optimistic). */
export function usePostMessage(caseId: string, myId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; text: string; json?: Json | null; visibleTo: string[] | null; parentId?: string | null; files?: string[] }) => {
      // One step in the database: the post and its attachments (3.F).
      const { error } = await getSupabase().rpc("post_message", {
        p_id: v.id, p_case: caseId, p_text: v.text, p_visible: v.visibleTo as string[],
        p_parent: v.parentId ?? undefined, p_files: v.files ?? [],
        p_json: (v.json ?? undefined) as Json,
      });
      if (error) throw error;
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: eventsKey(caseId) });
      const previous = qc.getQueryData<ThreadPages>(eventsKey(caseId));
      const now = new Date().toISOString();
      const topic = !v.parentId;
      const optimistic: ThreadRow = {
        id: v.id, parent_event_id: v.parentId ?? null, actor_id: myId ?? null, actor_email: null, event_type: "message",
        visible_to_user_ids: v.visibleTo, content_text: v.text || null, content_json: v.json ?? null,
        metadata: v.files?.length ? { files: v.files.length } : {}, created_at: now,
        edited_at: null, deleted_at: null, deleted_by: null,
        item_at: topic ? now : null, reply_count: topic ? 0 : null,
        resolved_at: null, resolved_by: null, converted_case_id: null,
      };
      qc.setQueryData<ThreadPages>(eventsKey(caseId), (old) =>
        old && { ...old, pages: old.pages.map((p, i) => (i === 0 ? [...p, optimistic] : p)) });
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(eventsKey(caseId), ctx.previous);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      qc.invalidateQueries({ queryKey: ["inbox"] });
      qc.invalidateQueries({ queryKey: ["files", caseId] });
    },
  });
}

function useTopicAction<V>(caseId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      qc.invalidateQueries({ queryKey: ["subcases"] });
      qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

/** Mark a topic as resolved or reopen it. */
export function useResolveTopic(caseId: string) {
  return useTopicAction(caseId, async (v: { topicId: string; resolved: boolean }) => {
    const { error } = await getSupabase().rpc("set_topic_resolved", { p_topic: v.topicId, p_resolved: v.resolved });
    if (error) throw error;
  });
}

/** Turn a topic into a subcase. Returns the new case's id. */
export function useConvertTopic(caseId: string) {
  return useTopicAction(caseId, async (v: { topicId: string; title: string }) => {
    const { data, error } = await getSupabase().rpc("topic_to_subcase", { p_topic: v.topicId, p_title: v.title });
    if (error) throw error;
    return data;
  });
}

/** Am I an admin of the organization (to delete others' posts, see history and purge)? */
export function useIsOrgAdmin(orgId: string | undefined) {
  return useQuery({
    queryKey: ["isOrgAdmin", orgId],
    enabled: Boolean(orgId),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("is_org_member", { target_org_id: orgId!, min_role: "admin" });
      if (error) throw error;
      return Boolean(data);
    },
    staleTime: 5 * 60_000,
  });
}

/** Earlier versions of a post that I may see (RLS: author, admin, or changed after 15 min). */
export function useRevisions(eventId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["revisions", eventId],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("case_event_revisions")
        .select("id, content_text, version_written_at, replaced_at, replaced_by, change")
        .eq("event_id", eventId)
        .order("replaced_at", { ascending: true });
      if (error) throw error;
      return data;
    },
  });
}

function useEventAction<V>(caseId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      qc.invalidateQueries({ queryKey: ["revisions"] });
      qc.invalidateQueries({ queryKey: ["files", caseId] });
    },
  });
}

export function useEditEvent(caseId: string) {
  return useEventAction(caseId, async (v: { eventId: string; text: string; json?: Json | null; files?: string[] }) => {
    const { error } = await getSupabase().rpc("edit_event", {
      p_event: v.eventId, p_text: v.text, p_json: (v.json ?? undefined) as Json, p_files: v.files ?? [],
    });
    if (error) throw error;
  });
}

export function useDeleteEvent(caseId: string) {
  return useEventAction(caseId, async (v: { eventId: string }) => {
    const { error } = await getSupabase().rpc("delete_event", { p_event: v.eventId });
    if (error) throw error;
  });
}

export function usePurgeEvent(caseId: string) {
  return useEventAction(caseId, async (v: { eventId: string; reason: string }) => {
    const { error } = await getSupabase().rpc("purge_event", { p_event: v.eventId, p_reason: v.reason });
    if (error) throw error;
  });
}

// ---------------------------------------------------------------------------
// Report a post (3.B). The admin sees reported posts only, never the case.
// ---------------------------------------------------------------------------

/** Posts in the case that I have an open report on. */
export function useMyReports(caseId: string, me: string | null | undefined) {
  return useQuery({
    queryKey: ["myReports", caseId],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("event_reports")
        .select("event_id")
        .eq("case_id", caseId)
        .eq("reported_by", me!)
        .eq("status", "open");
      if (error) throw error;
      return new Set(data.map((r) => r.event_id));
    },
  });
}

export function useReportEvent(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { eventId: string; reason: string }) => {
      const { error } = await getSupabase().rpc("report_event", { p_event: v.eventId, p_reason: v.reason });
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["myReports", caseId] });
      qc.invalidateQueries({ queryKey: ["reports"] });
    },
  });
}

/** Number of reported posts waiting for me as an admin (0 if I am not an admin). */
export function useOpenReportCount() {
  return useQuery({
    queryKey: ["reports", "count"],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("open_report_count");
      if (error) throw error;
      return data ?? 0;
    },
    staleTime: 60_000,
  });
}

export type OpenReport = {
  event_id: string;
  org_name: string;
  author_name: string | null;
  content_text: string | null;
  written_at: string;
  edited_at: string | null;
  reports: { reason: string; at: string; by: string | null }[];
  first_reported_at: string;
};

export function useOpenReports() {
  return useQuery({
    queryKey: ["reports", "list"],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("open_reports");
      if (error) throw error;
      return (data ?? []) as unknown as OpenReport[];
    },
  });
}

/** The admin handles a report: delete the post, purge it or dismiss. */
export function useHandleReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { eventId: string; action: "remove" | "purge" | "dismiss"; reason?: string }) => {
      const sb = getSupabase();
      const { error } =
        v.action === "remove"
          ? await sb.rpc("delete_event", { p_event: v.eventId })
          : v.action === "purge"
            ? await sb.rpc("purge_event", { p_event: v.eventId, p_reason: v.reason ?? "" })
            : await sb.rpc("dismiss_reports", { p_event: v.eventId });
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

// ---------------------------------------------------------------------------
// UI language (decision 2026-12-21): the user's own choice (NULL = none), else the
// organization's default, else the browser's language (resolveLocale in shared).
// ---------------------------------------------------------------------------

/** Email notifications (decision 2026-12-25): grouped within 10 minutes, once a day, or off. */
export const NOTIFY_MODES = ["batched", "daily", "off"] as const;
export type NotifyMode = (typeof NOTIFY_MODES)[number];

export function useNotifyMode(me: string | null | undefined) {
  return useQuery({
    queryKey: ["notifyMode", me],
    enabled: Boolean(me),
    queryFn: async (): Promise<NotifyMode> => {
      const { data, error } = await getSupabase().from("user_preferences").select("notify_mode").eq("user_id", me!).single();
      if (error) throw error;
      return data.notify_mode as NotifyMode;
    },
    staleTime: Infinity,
  });
}

export function useSaveNotifyMode(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (mode: NotifyMode) => {
      const { error } = await getSupabase().from("user_preferences").update({ notify_mode: mode }).eq("user_id", me!);
      if (error) throw error;
    },
    onMutate: (mode) => qc.setQueryData(["notifyMode", me], mode),
    onError: () => qc.invalidateQueries({ queryKey: ["notifyMode", me] }),
  });
}

/** Planning on or off – my own choice (0033). Off hides it everywhere; nothing is removed. */
export function usePlanningEnabled(me: string | null | undefined) {
  return useQuery({
    queryKey: ["planningEnabled", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("user_preferences").select("planning_enabled").eq("user_id", me!).single();
      if (error) throw error;
      return data.planning_enabled;
    },
    staleTime: Infinity,
  });
}

export function useSavePlanningEnabled(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) => {
      const { error } = await getSupabase().from("user_preferences").update({ planning_enabled: on }).eq("user_id", me!);
      if (error) throw error;
    },
    onMutate: (on) => qc.setQueryData(["planningEnabled", me], on),
    onError: () => qc.invalidateQueries({ queryKey: ["planningEnabled", me] }),
  });
}

/** My focus factor (0–1): the share of the scheduled time planning counts as effective (3.H.2). */
export function useFocusFactor(me: string | null | undefined) {
  return useQuery({
    queryKey: ["focusFactor", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("user_preferences").select("focus_factor").eq("user_id", me!).single();
      if (error) throw error;
      return Number(data.focus_factor);
    },
  });
}

export function useSaveFocusFactor(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (factor: number) => {
      const { error } = await getSupabase().from("user_preferences").update({ focus_factor: factor }).eq("user_id", me!);
      if (error) throw error;
    },
    onMutate: (factor) => qc.setQueryData(["focusFactor", me], factor),
    // The whole planning is counted with it: fetch it again.
    onSettled: () => qc.invalidateQueries(),
  });
}

export type MyLocale = { chosen: string | null; orgDefault: string | null };

export function useMyLocale(me: string | null | undefined) {
  return useQuery({
    queryKey: ["locale", me],
    enabled: Boolean(me),
    queryFn: async (): Promise<MyLocale> => {
      const { data, error } = await getSupabase().rpc("my_locale");
      if (error) throw error;
      const row = data?.[0];
      return { chosen: row?.chosen ?? null, orgDefault: row?.org_default ?? null };
    },
    staleTime: Infinity,
  });
}

/** Save my own choice; null = follow the organization's default again. */
export function useSaveLocale(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (locale: string | null) => {
      if (!me) return;
      const { error } = await getSupabase().from("user_preferences").update({ locale }).eq("user_id", me);
      if (error) throw error;
    },
    onSuccess: (_d, locale) =>
      qc.setQueryData<MyLocale>(["locale", me], (old) => ({ orgDefault: old?.orgDefault ?? null, chosen: locale })),
  });
}

export type AdminOrg = { id: string; name: string; locale: string; managed_by_org_id: string | null };

/** Organizations (not personal workspaces) where I am an admin – they can set the default language. */
export function useMyAdminOrgs(me: string | null | undefined) {
  return useQuery({
    queryKey: ["adminOrgs", me],
    enabled: Boolean(me),
    queryFn: async (): Promise<AdminOrg[]> => {
      const { data, error } = await getSupabase()
        .from("organization_members")
        .select("role, organizations(id, name, org_type, locale, managed_by_org_id)")
        .eq("user_id", me!)
        .in("role", ["owner", "admin"]);
      if (error) throw error;
      return (data ?? [])
        .map((m) => m.organizations)
        .filter((o): o is NonNullable<typeof o> => Boolean(o) && o!.org_type !== "personal")
        .map((o) => ({ id: o.id, name: o.name, locale: o.locale, managed_by_org_id: o.managed_by_org_id }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

export function useSetOrgLocale(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { orgId: string; locale: string }) => {
      const { data, error } = await getSupabase()
        .from("organizations")
        .update({ locale: v.locale })
        .eq("id", v.orgId)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw Object.assign(new Error("forbidden"), { code: "42501" });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["adminOrgs", me] });
      void qc.invalidateQueries({ queryKey: ["locale", me] });
    },
  });
}

// ---------------------------------------------------------------------------
// Invitations (decision 2026-12-21): only owners; role suggested by organization.
// ---------------------------------------------------------------------------

/** Suggested role for an address (participant for a colleague, otherwise guest). */
export async function suggestInviteRole(caseId: string, email: string): Promise<"participant" | "guest"> {
  const { data, error } = await getSupabase().rpc("suggest_invite_role", { p_case: caseId, p_email: email });
  if (error) throw error;
  return data === "participant" ? "participant" : "guest";
}

/** Invite through the server, which creates a dormant account when the address has none. */
export function useInvite(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { email: string; role: "participant" | "guest" }) => {
      const res = await fetch("/api/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ caseId, email: v.email, role: v.role }),
      });
      const body = (await res.json().catch(() => ({}))) as { userId?: string; created?: boolean; message?: string; code?: string };
      if (!res.ok) throw Object.assign(new Error(body.message ?? "generic"), { code: body.code });
      return { userId: body.userId!, created: Boolean(body.created) };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["people", caseId] });
      void qc.invalidateQueries({ queryKey: eventsKey(caseId) });
    },
  });
}

export function useRemoveParticipant(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await getSupabase().rpc("remove_participant", { p_case: caseId, p_user: userId });
      if (error) throw error;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["people", caseId] });
      void qc.invalidateQueries({ queryKey: eventsKey(caseId) });
    },
  });
}

// ---------------------------------------------------------------------------
// Files (3.F, decision 2026-12-21): reserve → upload to Storage → finish (0017).
// ---------------------------------------------------------------------------

export const filesKey = (caseId: string, includeThread: boolean) => ["files", caseId, includeThread] as const;

export function useCaseFiles(caseId: string, includeThread: boolean) {
  return useQuery({
    queryKey: filesKey(caseId, includeThread),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("case_files", { p_case: caseId, p_include_thread: includeThread });
      if (error) throw error;
      return data;
    },
  });
}

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Upload one file to a case. */
export async function uploadCaseFile(caseId: string, file: File, source: "case" | "description" | "thread" = "case") {
  const sb = getSupabase();
  const { data, error } = await sb.rpc("begin_upload", {
    p_case: caseId, p_name: file.name, p_mime: file.type || "application/octet-stream", p_size: file.size, p_source: source,
  });
  if (error) throw error;
  const slot = data[0];
  const up = await sb.storage.from("files").upload(slot.storage_path, file, {
    contentType: file.type || "application/octet-stream", upsert: false,
  });
  if (up.error) throw up.error;
  const done = await sb.rpc("finish_upload", { p_file: slot.file_id });
  if (done.error) throw done.error;
  return slot;
}

export function useUploadFiles(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) await uploadCaseFile(caseId, f);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["files", caseId] });
      void qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      void qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

export function useRemoveFile(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fileId: string) => {
      const { error } = await getSupabase().rpc("remove_attachment", { p_case: caseId, p_file: fileId });
      if (error) throw error;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["files", caseId] });
      void qc.invalidateQueries({ queryKey: eventsKey(caseId) });
    },
  });
}

/** Open a file through a short-lived signed link (downloaded, never shown inline on our domain). */
export async function openCaseFile(path: string, name: string) {
  const { data, error } = await getSupabase().storage.from("files").createSignedUrl(path, 60, { download: name });
  if (error) throw error;
  window.location.assign(data.signedUrl);
}

/** May I edit the case (owner, participant or member of its organization – not guests)? */
export function useCanContribute(caseId: string) {
  return useQuery({
    queryKey: ["canContribute", caseId],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("can_contribute", { target_case_id: caseId });
      if (error) throw error;
      return Boolean(data);
    },
    staleTime: 60_000,
  });
}

/** A short-lived link to show an image from the description inline. */
export function useImageUrl(path: string | null) {
  return useQuery({
    queryKey: ["imageUrl", path],
    enabled: Boolean(path),
    queryFn: async () => {
      const { data, error } = await getSupabase().storage.from("files").createSignedUrl(path!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
    staleTime: 50 * 60_000,
  });
}

/**
 * Search (0029): cases (title, description) and posts – only what I can open. The database does the
 * matching; the words are the same on both sides (searchTerms in shared).
 */
export function useSearch(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: ["search", query],
    enabled: canSearch(query),
    queryFn: async () => {
      const supabase = getSupabase();
      const [cases, posts] = await Promise.all([
        supabase.rpc("search_cases", { p_q: query, p_limit: 20 }),
        supabase.rpc("search_posts", { p_q: query, p_limit: 30 }),
      ]);
      if (cases.error) throw cases.error;
      if (posts.error) throw posts.error;
      return { cases: cases.data ?? [], posts: posts.data ?? [] };
    },
    staleTime: 10_000,
    placeholderData: (previous) => previous, // keep the last results while typing
  });
}

// ---------------------------------------------------------------------------
// Resource planning: availability (0030, 3.H.1). Paid plans or a trial; checked in the database.
// ---------------------------------------------------------------------------
export type PlanningOrg = Database["public"]["Functions"]["my_planning_orgs"]["Returns"][number];
export type AvailabilityDay = Database["public"]["Functions"]["availability"]["Returns"][number];

export function useMyPlanningOrgs(me: string | null | undefined) {
  return useQuery({
    queryKey: ["planningOrgs", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_planning_orgs");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAvailability(user: string | null | undefined, from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: ["availability", user, from, to],
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("availability", { p_user: user!, p_from: from, p_to: to });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useWorkCycle(user: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["workCycle", user],
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const supabase = getSupabase();
      const [cycle, days] = await Promise.all([
        supabase.from("work_cycles").select("weeks, week1_start").eq("user_id", user!).maybeSingle(),
        supabase.from("work_cycle_days").select("week_no, weekday, minutes").eq("user_id", user!),
      ]);
      if (cycle.error) throw cycle.error;
      if (days.error) throw days.error;
      return { cycle: cycle.data, days: days.data ?? [] };
    },
  });
}

export function useDaysOff(user: string | null | undefined, from: string, enabled = true) {
  return useQuery({
    queryKey: ["daysOff", user, from],
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().from("user_days_off")
        .select("day, minutes, kind, note").eq("user_id", user!).gte("day", from).order("day");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useOrgDaysOff(org: string | null | undefined, from: string) {
  return useQuery({
    queryKey: ["orgDaysOff", org, from],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("org_days_off")
        .select("day, minutes, label").eq("org_id", org!).gte("day", from).order("day");
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** One mutation for every planning change; afterwards everything planning-related is fetched again. */
type PlanningChange =
  | { op: "trial"; org: string }
  | { op: "cycle"; user: string; weeks: number; week1Start: string; minutes: number[] }
  | { op: "daysOff"; user: string; from: string; to: string; minutes: number; kind: string; note: string }
  | { op: "removeDaysOff"; user: string; from: string; to: string }
  | { op: "orgDaysOff"; org: string; from: string; to: string; minutes: number; label: string }
  | { op: "removeOrgDaysOff"; org: string; from: string; to: string }
  | { op: "saveEngagement"; id: string | null; user: string | null; org: string | null; starts: string; ends: string | null;
      weeks: number; week1Start: string; minutes: number[]; address?: string;
      /** The engagement's name (0064); onlyName: nothing else changed, so no new approval is needed. */
      name?: string | null; onlyName?: boolean }
  | { op: "proposeByEmail"; org: string; email: string; starts: string; ends: string | null;
      weeks: number; week1Start: string; minutes: number[] }
  | { op: "proposeEngagements"; lender: string | null; org: string | null; email: string | null; adminContact: boolean; name: string | null;
      rows: { user: string; starts: string; ends: string | null; weeks: number; week1_start: string; minutes: number[] }[] }
  | { op: "acceptMany"; ids: string[] }
  | { op: "removeMany"; ids: string[] }
  | { op: "acceptEngagement"; id: string }
  | { op: "adjustDay"; user: string; day: string; minutes: number }
  | { op: "removeAdjustment"; user: string; day: string }
  | { op: "removeEngagement"; id: string };

/** Save an engagement and, for a new one with an address at the customer, that address (0056). */
async function saveEngagement(c: Extract<PlanningChange, { op: "saveEngagement" }>) {
  const s = getSupabase();
  if (c.onlyName && c.id) return await s.rpc("set_engagement_name", { p_id: c.id, p_name: c.name as string });
  const r = await s.rpc("save_engagement", {
    p_id: c.id as string, p_user: c.user as string, p_org: c.org as string, p_starts: c.starts,
    p_ends: c.ends as string, p_weeks: c.weeks, p_week1_start: c.week1Start, p_minutes: c.minutes });
  if (!r.error && c.name !== undefined) {
    const n = await s.rpc("set_engagement_name", { p_id: r.data as string, p_name: c.name as string });
    if (n.error) return n;
  }
  if (r.error || !c.address) return r;
  return await s.rpc("set_engagement_address", { p_id: r.data as string, p_email: c.address });
}

/** Accept or decline a round of proposals (0063), one after the other; stops at the first error. */
async function eachEngagement(fn: "accept_engagement" | "remove_engagement", ids: string[]) {
  const s = getSupabase();
  for (const id of ids) {
    const r = await s.rpc(fn, { p_id: id });
    if (r.error) return r;
  }
  return { error: null };
}

export function usePlanningChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: PlanningChange) => {
      const s = getSupabase();
      const { error } =
        c.op === "trial" ? await s.rpc("start_planning_trial", { p_org: c.org })
        : c.op === "cycle" ? await s.rpc("set_work_cycle", { p_user: c.user, p_weeks: c.weeks, p_week1_start: c.week1Start, p_minutes: c.minutes })
        : c.op === "daysOff" ? await s.rpc("set_days_off", { p_user: c.user, p_from: c.from, p_to: c.to, p_minutes: c.minutes, p_kind: c.kind, p_note: c.note })
        : c.op === "removeDaysOff" ? await s.rpc("remove_days_off", { p_user: c.user, p_from: c.from, p_to: c.to })
        : c.op === "orgDaysOff" ? await s.rpc("set_org_days_off", { p_org: c.org, p_from: c.from, p_to: c.to, p_minutes: c.minutes, p_label: c.label })
        : c.op === "removeOrgDaysOff" ? await s.rpc("remove_org_days_off", { p_org: c.org, p_from: c.from, p_to: c.to })
        : c.op === "saveEngagement" ? await saveEngagement(c)
        : c.op === "proposeByEmail" ? await s.rpc("propose_engagement_by_email", {
            p_org: c.org, p_email: c.email, p_starts: c.starts, p_ends: c.ends as string,
            p_weeks: c.weeks, p_week1_start: c.week1Start, p_minutes: c.minutes })
        : c.op === "proposeEngagements" ? await s.rpc("propose_engagements", {
            p_lender: c.lender as string, p_org: c.org as string, p_email: c.email as string,
            p_admin_contact: c.adminContact, p_name: c.name as string, p_rows: c.rows })
        : c.op === "acceptMany" ? await eachEngagement("accept_engagement", c.ids)
        : c.op === "removeMany" ? await eachEngagement("remove_engagement", c.ids)
        : c.op === "acceptEngagement" ? await s.rpc("accept_engagement", { p_id: c.id })
        : c.op === "adjustDay" ? await s.rpc("set_day_adjustment", { p_user: c.user, p_day: c.day, p_minutes: c.minutes })
        : c.op === "removeAdjustment" ? await s.rpc("remove_day_adjustment", { p_user: c.user, p_day: c.day })
        : await s.rpc("remove_engagement", { p_id: c.id });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of ["planningOrgs", "availability", "workCycle", "daysOff", "orgDaysOff", "planningTime", "planningLoad",
        "engagements", "planningPeople", "engagementNews", "engagementCustomers", "engagementRequests", "myOrgs", "orgDirectory", "lendingCustomers"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

// ---------------------------------------------------------------------------
// Own organization and engagements (0031, 3.H.1): time per pool, load, people.
// The generated types say "never null"; these say what the functions actually return.
// ---------------------------------------------------------------------------
export type Engagement = Omit<Database["public"]["Functions"]["engagements_for"]["Returns"][number], "ends_on" | "accepted_at" | "user_name" | "name"> & {
  name: string | null; ends_on: string | null; accepted_at: string | null; user_name: string | null; my_side: "person" | "org" | "both";
};
export type PlanningTimeRow = Omit<Database["public"]["Functions"]["planning_time"]["Returns"][number], "org_id" | "engagement_id" | "wanted"> & {
  org_id: string | null; engagement_id: string | null; wanted: number | null;
};
export type PlanningLoadRow = Omit<Database["public"]["Functions"]["planning_load"]["Returns"][number],
  "title" | "pool_org" | "due_date" | "start_date" | "priority" | "owner_org_name" | "project_id" | "project_title"> & {
  title: string | null; pool_org: string | null; due_date: string | null; start_date: string | null; priority: number | null;
  owner_org_name: string | null; project_id: string | null; project_title: string | null;
};
export type PlanningPerson = Omit<Database["public"]["Functions"]["planning_people"]["Returns"][number], "display_name"> & { display_name: string | null };

/** org = a customer looking at its own engagement time; without = the person's side. */
export function usePlanningTime(user: string | null | undefined, from: string, to: string, org?: string | null, enabled = true) {
  return useQuery({
    queryKey: ["planningTime", user, from, to, org ?? null],
    ...PLANNING_QUERY,
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("planning_time",
        { p_user: user!, p_from: from, p_to: to, ...(org ? { p_org: org } : {}) });
      if (error) throw error;
      return (data ?? []) as PlanningTimeRow[];
    },
  });
}

export function usePlanningLoad(user: string | null | undefined, org?: string | null, enabled = true) {
  return useQuery({
    queryKey: ["planningLoad", user, org ?? null],
    ...PLANNING_QUERY,
    enabled: Boolean(user) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("planning_load", { p_user: user!, ...(org ? { p_org: org } : {}) });
      if (error) throw error;
      return (data ?? []) as PlanningLoadRow[];
    },
  });
}

export function useEngagements(filter: { user?: string | null; org?: string | null }, enabled = true) {
  return useQuery({
    queryKey: ["engagements", filter.user ?? null, filter.org ?? null],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("engagements_for", {
        ...(filter.user ? { p_user: filter.user } : {}), ...(filter.org ? { p_org: filter.org } : {}) });
      if (error) throw error;
      return (data ?? []) as Engagement[];
    },
  });
}

export function usePlanningPeople(org: string | null | undefined) {
  return useQuery({
    queryKey: ["planningPeople", org],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("planning_people", { p_org: org! });
      if (error) throw error;
      return (data ?? []) as PlanningPerson[];
    },
  });
}

// ---------------------------------------------------------------------------
// Team planning (0034, 3.H.5): an organization's people and projects in two calls.
// ---------------------------------------------------------------------------
export type TeamLoadRow = Omit<Database["public"]["Functions"]["team_load"]["Returns"][number],
  "title" | "pool_org" | "project_id" | "project_title" | "due_date" | "start_date" | "priority" | "owner_org_name"> & {
  title: string | null; pool_org: string | null; project_id: string | null; project_title: string | null;
  due_date: string | null; start_date: string | null; priority: number | null; owner_org_name: string | null;
};
export type TeamTimeRow = Omit<Database["public"]["Functions"]["team_time"]["Returns"][number], "org_id" | "org_name" | "wanted"> & {
  org_id: string | null; org_name: string | null; wanted: number | null;
};

export function useTeamLoad(org: string | null | undefined) {
  return useQuery({
    queryKey: ["planningLoad", "team", org],
    ...PLANNING_QUERY,
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("team_load", { p_org: org! });
      if (error) throw error;
      return (data ?? []) as TeamLoadRow[];
    },
  });
}

type TeamCaseFn = Database["public"]["Functions"]["team_case"]["Returns"][number];
/** A case's metadata for the organization's admin (0036) – never its content. */
export type TeamCase = Omit<TeamCaseFn, "project_title" | "due_date" | "start_date" | "remaining_minutes" | "priority" | "assignee_id" | "helpers"> & {
  project_title: string | null; due_date: string | null; start_date: string | null;
  remaining_minutes: number | null; priority: number | null; assignee_id: string | null;
  helpers: CaseHelper[];
};
/** A resource on a case (0037): a person helping with a number of minutes. */
export type CaseHelper = { user_id: string; minutes: number };

export function useCaseHelpers(caseId: string) {
  return useQuery({
    queryKey: ["helpers", caseId],
    queryFn: async () => {
      const { data, error } = await getSupabase().from("case_helpers").select("user_id, minutes").eq("case_id", caseId).order("created_at");
      if (error) throw error;
      return data as CaseHelper[];
    },
  });
}

/** Add, change or remove (minutes 0) a resource; from team planning with the organization. */
export function useSetCaseHelper(caseId: string, org?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { user: string; minutes: number }) => {
      const { error } = await getSupabase().rpc("set_case_helper", { p_case: caseId, p_user: p.user, p_minutes: p.minutes, p_org: org });
      if (error) throw error;
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["helpers", caseId] }),
      qc.invalidateQueries({ queryKey: ["teamCase"] }),
      refreshPlanning(qc, "soon"),
      qc.invalidateQueries({ queryKey: ["inbox"] }),
      qc.invalidateQueries({ queryKey: eventsKey(caseId) }),
      qc.invalidateQueries({ queryKey: ["people", caseId] }),
    ]),
  });
}

export function useTeamCase(org: string | null | undefined, id: string) {
  return useQuery({
    queryKey: ["teamCase", org, id],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("team_case", { p_org: org!, p_case: id });
      if (error) throw error;
      return ((data ?? []) as TeamCase[])[0] ?? null;
    },
  });
}

/** The people who can be given work from team planning (0039): own members and lent consultants. */
export type TeamPerson = { user_id: string; display_name: string | null; is_own: boolean };
export function useTeamPeople(org: string | null | undefined) {
  return useQuery({
    queryKey: ["teamPeople", org],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("team_people", { p_org: org! });
      if (error) throw error;
      return (data ?? []) as TeamPerson[];
    },
  });
}

/** Create a project from team planning (0038): owner, members, then its subcases one by one. */
export function useTeamCreateProject(org: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { title: string; owner: string; members: string[];
                            subcases: { title: string; assignee: string; due: string | null; remaining: number | null }[] }) => {
      const sb = getSupabase();
      const { data: id, error } = await sb.rpc("team_create_project", { p_org: org, p_title: p.title, p_owner: p.owner, p_members: p.members });
      if (error) throw error;
      for (const s of p.subcases) {
        const r = await sb.rpc("team_add_subcase", {
          p_org: org, p_parent: id, p_title: s.title, p_assignee: s.assignee,
          p_due: s.due ?? undefined, p_remaining: s.remaining ?? undefined,
        });
        if (r.error) throw r.error;
      }
      return id as string;
    },
    onSettled: () => Promise.all([refreshPlanning(qc, "soon"), qc.invalidateQueries({ queryKey: ["inbox"] })]),
  });
}

/** A subcase from team planning (0038), also without access to the parent. */
export function useTeamAddSubcase(org: string, parent: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: { title: string; assignee: string; due: string | null; remaining: number | null }) => {
      const { data, error } = await getSupabase().rpc("team_add_subcase", {
        p_org: org, p_parent: parent, p_title: s.title, p_assignee: s.assignee,
        p_due: s.due ?? undefined, p_remaining: s.remaining ?? undefined,
      });
      if (error) throw error;
      return data as string;
    },
    onSettled: () => Promise.all([
      refreshPlanning(qc, "soon"), qc.invalidateQueries({ queryKey: ["inbox"] }),
      qc.invalidateQueries({ queryKey: ["subcases"] }),
    ]),
  });
}

/** A comment from team planning (0038), marked as such; plain text. */
export function useTeamPostMessage(org: string, caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (text: string) => {
      const { error } = await getSupabase().rpc("team_post_message", { p_org: org, p_case: caseId, p_text: text });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: eventsKey(caseId) }),
  });
}

/** Change deadline and assignee from team planning; the database logs it in the case's thread. */
export function useTeamUpdateCase(org: string, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { due: string; assignee: string; remaining: number }) => {
      const { error } = await getSupabase().rpc("team_update_case", {
        p_org: org, p_case: id, p_due: p.due, p_assignee: p.assignee, p_remaining: p.remaining,
      });
      if (error) throw error;
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["teamCase", org, id] }),
      refreshPlanning(qc, "soon"),
      qc.invalidateQueries({ queryKey: caseKey(id) }),
      qc.invalidateQueries({ queryKey: ["helpers", id] }),
      qc.invalidateQueries({ queryKey: ["inbox"] }),
    ]),
  });
}

export function useTeamTime(org: string | null | undefined, from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: ["planningTime", "team", org, from, to],
    ...PLANNING_QUERY,
    enabled: Boolean(org) && Boolean(from) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("team_time", { p_org: org!, p_from: from, p_to: to });
      if (error) throw error;
      return (data ?? []) as TeamTimeRow[];
    },
  });
}

// ----------------------------------------------------------------------------
// System admin (0040)
// ----------------------------------------------------------------------------
export function useIsSystemAdmin(me: string | null | undefined) {
  return useQuery({
    queryKey: ["isSystemAdmin", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("is_system_admin");
      if (error) throw error;
      return data === true;
    },
  });
}

export type SysOrgAdmin = { user_id: string; role: string; name: string | null; email: string | null };
export type SysOrg = Omit<Database["public"]["Functions"]["sys_orgs"]["Returns"][number], "admins" | "price_per_user_ore"> & {
  admins: SysOrgAdmin[]; price_per_user_ore: number | null;
};

export function useSysOrgs(enabled: boolean) {
  return useQuery({
    queryKey: ["sysOrgs"],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("sys_orgs");
      if (error) throw error;
      return (data ?? []) as SysOrg[];
    },
  });
}

/** The system admin's changes: create, plan and price, admins. */
export function useSysChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op:
      | { kind: "create"; name: string; plan: string; demo: boolean }
      | { kind: "update"; org: string; plan: string; price: number | null }
      | { kind: "admin"; org: string; email: string; admin: boolean }) => {
      const sb = getSupabase();
      const { error } = op.kind === "create"
        ? await sb.rpc("sys_create_org", { p_name: op.name, p_plan: op.plan, p_is_demo: op.demo })
        : op.kind === "update"
          ? await sb.rpc("sys_update_org", { p_org: op.org, p_plan: op.plan, p_price_per_user_ore: op.price as number })
          : await sb.rpc("sys_set_admin", { p_org: op.org, p_email: op.email, p_admin: op.admin });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["sysOrgs"] }),
  });
}

// ----------------------------------------------------------------------------
// Planning is secondary (decision 2026-12-26): it may lag, the cases may not
// ----------------------------------------------------------------------------
/**
 * Planning reads stay fresh for a while and keep showing the last result while a new one comes;
 * they never hold up a page.
 */
const PLANNING_QUERY = { staleTime: 30_000, placeholderData: keepPreviousData } as const;

let soonTimer: ReturnType<typeof setTimeout> | null = null;
let lazyTimer: ReturnType<typeof setTimeout> | null = null;
let lastLazy = 0;

/**
 * After a change to cases: the planning is marked out of date at once (a page opened next fetches
 * it), but what is on screen is fetched again later, once for many changes – "soon" after my own
 * change (2 s after the last one), "lazy" after others' (at most every 30 s). So a burst of case
 * updates never turns into a burst of planning calculations.
 */
export function refreshPlanning(qc: QueryClient, when: "soon" | "lazy") {
  void qc.invalidateQueries({ queryKey: ["planningLoad"], refetchType: "none" });
  const run = () => { void qc.refetchQueries({ queryKey: ["planningLoad"], type: "active" }); };
  if (when === "soon") {
    if (soonTimer) clearTimeout(soonTimer);
    soonTimer = setTimeout(() => { soonTimer = null; run(); }, 2_000);
    return;
  }
  if (lazyTimer) return;
  const wait = Math.max(5_000, lastLazy + 30_000 - Date.now());
  lazyTimer = setTimeout(() => { lazyTimer = null; lastLazy = Date.now(); run(); }, wait);
}

// ----------------------------------------------------------------------------
// Project fields (0042)
// ----------------------------------------------------------------------------
export type FieldType = "text" | "number" | "date" | "boolean" | "choice" | "person";
export type ProjectField = { key?: string; label: string; type: FieldType; unit?: string; options?: string[]; default?: Json };
/** A field as a case sees it: with the project it comes from. */
export type CaseField = Required<Pick<ProjectField, "key">> & ProjectField & { project_id: string; project_title: string };
export type ProjectFieldsInfo = { own: (ProjectField & { key: string })[]; inherited: CaseField[]; can_edit: boolean; included: boolean };

export function useProjectFields(projectId: string) {
  return useQuery({
    queryKey: ["projectFields", projectId],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("project_fields", { p_project: projectId });
      if (error) throw error;
      return data as unknown as ProjectFieldsInfo;
    },
  });
}

export function useSaveProjectFields(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fields: ProjectField[]) => {
      const { error } = await getSupabase().rpc("set_project_fields", { p_project: projectId, p_fields: fields as unknown as Json });
      if (error) throw error;
    },
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: ["projectFields"] }),
      qc.invalidateQueries({ queryKey: ["caseFields"] }),
    ]),
  });
}

export function useCaseFields(caseId: string) {
  return useQuery({
    queryKey: ["caseFields", caseId],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("case_fields", { p_case: caseId });
      if (error) throw error;
      return (data ?? []) as unknown as CaseField[];
    },
  });
}

/** One value on a case; null clears it. The database checks it against the field's type. */
export function useSetCaseField(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { key: string; value: Json | null }) => {
      const { error } = await getSupabase().rpc("set_case_field", { p_case: caseId, p_key: p.key, p_value: p.value as Json });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: caseKey(caseId) }),
  });
}

// ---------------------------------------------------------------------------
// My profile: name and photo (0048, 3.I)
// ---------------------------------------------------------------------------
export type MyProfile = { first_name: string | null; last_name: string | null; display_name: string | null; avatar_path: string | null };

export function useMyProfile(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myProfile", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("user_preferences")
        .select("first_name, last_name, display_name, avatar_path").eq("user_id", me!).maybeSingle();
      if (error) throw error;
      return data as MyProfile | null;
    },
  });
}

export function useSaveMyName(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { first: string; last: string }) => {
      const { error } = await getSupabase().rpc("set_my_name", { p_first: p.first, p_last: p.last });
      if (error) throw error;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["myProfile", me] });
      void qc.invalidateQueries({ queryKey: ["people"] });
    },
  });
}

/** Upload a photo (already a small WebP) and point my profile at it; the old one is deleted. Null removes it. */
export function useSetMyPhoto(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File | null) => {
      const s = getSupabase();
      let path: string | null = null;
      if (file) {
        path = `${me}/${crypto.randomUUID()}.webp`;
        const up = await s.storage.from("avatars").upload(path, file, { contentType: "image/webp" });
        if (up.error) throw up.error;
      }
      const { data: old, error } = await s.rpc("set_my_avatar", { p_path: path as string });
      if (error) throw error;
      if (old) await s.storage.from("avatars").remove([old]);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["myProfile", me] });
      void qc.invalidateQueries({ queryKey: ["people"] });
    },
  });
}

/** Short-lived links to photos, fetched together (the bucket is private, 0048). */
export function usePhotoUrls(paths: (string | null | undefined)[]) {
  const wanted = [...new Set(paths.filter((p): p is string => Boolean(p)))].sort();
  return useQuery({
    queryKey: ["photoUrls", wanted],
    enabled: wanted.length > 0,
    staleTime: 50 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await getSupabase().storage.from("avatars").createSignedUrls(wanted, 3600);
      if (error) throw error;
      return Object.fromEntries((data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path!, d.signedUrl] as [string, string])) as Record<string, string>;
    },
  });
}

/** Photos of a list of people: user id → link (people without a photo are left out). */
export function usePeoplePhotos(people: { user_id: string; avatar_path?: string | null }[]) {
  const urls = usePhotoUrls(people.map((p) => p.avatar_path)).data ?? {};
  const out: Record<string, string> = {};
  for (const p of people) if (p.avatar_path && urls[p.avatar_path]) out[p.user_id] = urls[p.avatar_path];
  return out;
}

// ---------------------------------------------------------------------------
// Person cards for the person picker (0049, 3.I)
// ---------------------------------------------------------------------------
export type PersonRelation = "member" | "lent" | "external";
export type PersonCard = { user_id: string; display_name: string | null; avatar_path: string | null; own_org_name: string | null; relation: PersonRelation | null };

/** Who these people are relative to the organization: name, photo, own company and relation. */
export function usePersonCards(org: string | null | undefined, ids: string[]) {
  const wanted = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["personCards", org ?? null, wanted],
    enabled: wanted.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("person_cards", { p_org: org as string, p_users: wanted });
      if (error) throw error;
      return Object.fromEntries(((data ?? []) as PersonCard[]).map((c) => [c.user_id, c])) as Record<string, PersonCard>;
    },
  });
}

/** One person's card, for the dialog a click on a name opens (0060): with the e-mail address. */
export type PersonDetails = { user_id: string; display_name: string; avatar_path: string | null; email: string; own_org_name: string | null };
export function usePersonCard(user: string | null, org: string | null | undefined) {
  return useQuery({
    queryKey: ["personCard", user, org ?? null],
    enabled: Boolean(user),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("person_card", { p_user: user as string, p_org: org as string });
      if (error) throw error;
      return ((data ?? []) as PersonDetails[])[0] ?? null;
    },
  });
}

/** The deadline and time left a new case gets unless changed (0060). */
export function useNewCaseDefaults() {
  return useQuery({
    queryKey: ["newCaseDefaults"],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("new_case_defaults");
      if (error) throw error;
      return (data ?? [])[0] ?? null;
    },
  });
}

// ---------------------------------------------------------------------------
// My addresses (0050, 3.I)
// ---------------------------------------------------------------------------
export type MyAddress = { id: string; email: string; org_id: string | null; org_name: string | null; is_login: boolean };

export function useMyAddresses(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myAddresses", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_addresses");
      if (error) throw error;
      return (data ?? []) as MyAddress[];
    },
  });
}

/** The companies I belong to (not the private workspace): what an address can belong to. */
export function useMyCompanies(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myCompanies", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("organization_members")
        .select("organizations(id, name, org_type)").eq("user_id", me!);
      if (error) throw error;
      return (data ?? []).map((m) => m.organizations)
        .filter((o): o is NonNullable<typeof o> => Boolean(o) && o!.org_type === "business")
        .map((o) => ({ id: o.id, name: o.name }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

export function useAddressChange(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op: { kind: "org"; id: string; org: string | null } | { kind: "remove"; id: string }) => {
      const s = getSupabase();
      const { error } = op.kind === "org"
        ? await s.rpc("set_address_org", { p_identity: op.id, p_org: op.org as string })
        : await s.rpc("remove_address", { p_identity: op.id });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["myAddresses", me] }),
  });
}

/** Change the login address: Supabase confirms it by email, and the confirmed address is recorded (0050). */
export function useChangeLoginEmail() {
  return useMutation({
    mutationFn: async (email: string) => {
      const { error } = await getSupabase().auth.updateUser(
        { email },
        { emailRedirectTo: `${window.location.origin}/auth/confirm?next=/settings` });
      if (error) throw error;
    },
  });
}

// ---------------------------------------------------------------------------
// Invitations to an organization (0051, 3.I)
// ---------------------------------------------------------------------------
export type MyOrgInvitation = { id: string; org_name: string; role: string; email: string; invited_by_name: string | null; created_at: string };

export function useMyOrgInvitations(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myOrgInvitations", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_org_invitations");
      if (error) throw error;
      return (data ?? []) as MyOrgInvitation[];
    },
  });
}

export function useAnswerOrgInvitation(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { id: string; accept: boolean }) => {
      const { error } = await getSupabase().rpc("answer_org_invitation", { p_id: p.id, p_accept: p.accept });
      if (error) throw error;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["myOrgInvitations", me] });
      void qc.invalidateQueries({ queryKey: ["myAddresses", me] });
      void qc.invalidateQueries({ queryKey: ["myCompanies", me] });
    },
  });
}

export type OrgPerson = {
  user_id: string | null; display_name: string | null; avatar_path: string | null; role: string; employment: "primary" | "secondary" | null; leaving: boolean | null;
  address: string | null; invitation_id: string | null; invited_email: string | null; invited_at: string | null; expired: boolean | null;
};

export function useOrgPeople(org: string) {
  return useQuery({
    queryKey: ["orgPeople", org],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("org_people", { p_org: org });
      if (error) throw error;
      return (data ?? []) as OrgPerson[];
    },
  });
}

export function useOrgInvite(org: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op: { kind: "invite"; email: string; role: "member" | "admin" } | { kind: "cancel"; id: string }) => {
      const s = getSupabase();
      const { error } = op.kind === "invite"
        ? await s.rpc("invite_to_org", { p_org: org, p_email: op.email, p_role: op.role })
        : await s.rpc("cancel_org_invitation", { p_id: op.id });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["orgPeople", org] }),
  });
}

// ---------------------------------------------------------------------------
// Invitation links, roles, the system admin's invitations (0052, 3.I)
// ---------------------------------------------------------------------------
/** The link of an open invitation; the admin sends it until the app sends email itself. */
export async function invitationLink(id: string): Promise<string> {
  const { data, error } = await getSupabase().rpc("org_invitation_token", { p_id: id });
  if (error) throw error;
  return `${window.location.origin}/invite/${data as string}`;
}

export type InvitationByLink = { org_name: string; role: string; email: string; invited_by_name: string | null; state: "open" | "expired" | "answered"; mine: boolean };

export function useInvitationByLink(token: string) {
  return useQuery({
    queryKey: ["invitationByLink", token],
    enabled: Boolean(token),
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("org_invitation_by_link", { p_token: token });
      if (error) throw error;
      return ((data ?? []) as InvitationByLink[])[0] ?? null;
    },
  });
}

export function useAnswerByLink(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (accept: boolean) => {
      const { error } = await getSupabase().rpc("answer_org_invitation_by_link", { p_token: token, p_accept: accept });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useSetMemberRole(org: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { user: string; role: "member" | "admin" }) => {
      const { error } = await getSupabase().rpc("set_member_role", { p_org: org, p_user: p.user, p_role: p.role });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["orgPeople", org] }),
  });
}

export type SysInvitation = { id: string; org_id: string; email: string; role: string; created_at: string; expired: boolean };

export function useSysInvitations(enabled: boolean) {
  return useQuery({
    queryKey: ["sysInvitations"],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("sys_open_invitations");
      if (error) throw error;
      return (data ?? []) as SysInvitation[];
    },
  });
}

export function useSysInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op: { kind: "invite"; org: string; email: string } | { kind: "cancel"; id: string }) => {
      const sb = getSupabase();
      const { error } = op.kind === "invite"
        ? await sb.rpc("sys_invite_admin", { p_org: op.org, p_email: op.email })
        : await sb.rpc("sys_cancel_invitation", { p_id: op.id });
      if (error) throw error;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["sysInvitations"] });
      void qc.invalidateQueries({ queryKey: ["sysOrgs"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Employed by several companies (0053, 3.I)
// ---------------------------------------------------------------------------
export type MyEmployer = {
  org_id: string; name: string; is_primary: boolean; pays_license: boolean; is_admin: boolean; has_planning: boolean;
  time_weeks: number | null; time_week1_start: string | null; time_minutes: number[] | null;
};

export function useMyEmployers(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myEmployers", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_employers");
      if (error) throw error;
      return (data ?? []) as MyEmployer[];
    },
  });
}

export function useEmploymentChange(me: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op:
      | { kind: "choose"; primary: string; license: string }
      | { kind: "time"; org: string; weeks: number; week1Start: string; minutes: number[] | null }) => {
      const sb = getSupabase();
      const { error } = op.kind === "choose"
        ? await sb.rpc("set_my_employment", { p_primary: op.primary, p_license: op.license })
        : await sb.rpc("set_employer_time", {
            p_user: me!, p_org: op.org, p_weeks: op.weeks, p_week1_start: op.week1Start, p_minutes: op.minutes as number[],
          });
      if (error) throw error;
    },
    // The primary employer decides the calendar and the pools: everything planning-related changes.
    onSettled: () => qc.invalidateQueries(),
  });
}

// ---------------------------------------------------------------------------
// The organization a case belongs to (0054, 3.I)
// ---------------------------------------------------------------------------
export type CaseOrg = { id: string; name: string; org_type: string; is_default: boolean };

/** The organizations I can create a case in, the default (the last one used) first. */
export function useMyCaseOrgs(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myCaseOrgs", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_case_orgs");
      if (error) throw error;
      return (data ?? []) as CaseOrg[];
    },
  });
}

/** Move a main case with its whole tree to another organization. */
export function useMoveCaseOrg(caseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ org, comment }: { org: string; comment?: string }) => {
      const { error } = await getSupabase().rpc("move_case_org", { p_case: caseId, p_org: org, p_comment: comment?.trim() || undefined });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries(),
  });
}

/** A main case moved out of an organization (0067): the notice to its admins and the org's log. */
export type CaseMove = {
  id: string; case_id: string; case_title: string; from_org: string; from_name: string;
  to_name: string | null; to_private: boolean; moved_by_name: string | null; moved_at: string;
  comment: string | null; cases: number; files: number; undone_at: string | null;
  returned_at: string | null; returned_by_name: string | null; can_return: boolean;
};

/** org = null: my unseen notices across the orgs I administer; an org: its log for the last year. */
export function useCaseMovesOut(me: string | null | undefined, org: string | null) {
  return useQuery({
    queryKey: ["caseMovesOut", me, org],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("case_moves_out", org ? { p_org: org } : {});
      if (error) throw error;
      return (data ?? []) as CaseMove[];
    },
  });
}

export function useCaseMoveAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "return" | "dismiss" }) => {
      const { error } = action === "return"
        ? await getSupabase().rpc("return_case_move", { p_move: id })
        : await getSupabase().rpc("dismiss_case_move", { p_move: id });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries(),
  });
}

// ---------------------------------------------------------------------------
// The engagement as the way in, managed customer organizations (0056, 3.I)
// ---------------------------------------------------------------------------
export type ManagedOrg = { id: string; name: string; members: number; created_at: string };

export function useManagedOrgs(manager: string, enabled = true) {
  return useQuery({
    queryKey: ["managedOrgs", manager],
    enabled: Boolean(manager) && enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("managed_orgs", { p_manager: manager });
      if (error) throw error;
      return (data ?? []) as ManagedOrg[];
    },
  });
}

export function useCreateManagedOrg(manager: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await getSupabase().rpc("create_managed_org", { p_manager: manager, p_name: name });
      if (error) throw error;
      return data as string;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["managedOrgs", manager] });
      void qc.invalidateQueries({ queryKey: ["adminOrgs"] });
      void qc.invalidateQueries({ queryKey: ["planningOrgs"] });
      void qc.invalidateQueries({ queryKey: ["engagementCustomers"] });
      void qc.invalidateQueries({ queryKey: ["lendingCustomers"] });
    },
  });
}

/** The customers an engagement for this person can be with (the person's side). */
export function useEngagementCustomers(user: string | null | undefined) {
  return useQuery({
    queryKey: ["engagementCustomers", user],
    enabled: Boolean(user),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("engagement_customers", { p_user: user! });
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; managed: boolean }[];
    },
  });
}

// ---------------------------------------------------------------------------
// A new customer by the contact's address; my organizations; an organization's people (0061)
// ---------------------------------------------------------------------------
export type CustomerLookup = {
  kind: "admin" | "member" | "domain" | "unknown" | "own_org"; org_id: string | null; org_name: string | null;
  contact_name: string | null; employer_id: string | null; can_create: boolean;
};
export function useFindCustomer() {
  return useMutation({
    mutationFn: async ({ user, email }: { user: string; email: string }) => {
      const { data, error } = await getSupabase().rpc("find_customer", { p_user: user, p_email: email });
      if (error) throw error;
      return ((data ?? []) as CustomerLookup[])[0] ?? null;
    },
  });
}

export type MyOrg = {
  id: string; name: string; kind: "primary" | "secondary" | "customer" | "managed" | "proposal";
  role: "owner" | "admin" | "member" | null; managed_by_name: string | null;
  starts_on: string | null; ends_on: string | null; waiting: "me" | "them" | null;
};
export function useMyOrgs(me: string | null | undefined) {
  return useQuery({
    queryKey: ["myOrgs", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_orgs");
      if (error) throw error;
      return (data ?? []) as MyOrg[];
    },
  });
}

export type DirectoryPerson = { user_id: string; display_name: string; avatar_path: string | null; role: string; is_employee: boolean };
export function useOrgDirectory(org: string, enabled: boolean) {
  return useQuery({
    queryKey: ["orgDirectory", org],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("org_directory", { p_org: org });
      if (error) throw error;
      return (data ?? []) as DirectoryPerson[];
    },
  });
}

/** Customers known to the lending side (0063): an organization I am admin of, or null = myself. */
export function useLendingCustomers(lender: string | null, enabled = true) {
  return useQuery({
    queryKey: ["lendingCustomers", lender],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("lending_customers", { p_lender: lender as string });
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; managed: boolean }[];
    },
  });
}

export type EngagementRequest = {
  id: string; batch_id: string; name: string | null; org_id: string; org_name: string; user_name: string; user_org_name: string | null;
  starts_on: string; ends_on: string | null; minutes: number[]; weeks: number; contact_email: string | null;
};
/** Proposals from a person's side waiting for me as the customer's admin (0061). */
export function useEngagementRequests(me: string | null | undefined) {
  return useQuery({
    queryKey: ["engagementRequests", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("engagement_requests");
      if (error) throw error;
      return (data ?? []) as EngagementRequest[];
    },
  });
}

export type EngagementNews = {
  id: string; org_name: string; starts_on: string; ends_on: string | null; minutes: number[]; weeks: number;
  state: "proposal" | "started"; by_name: string | null;
};

export function useEngagementNews(me: string | null | undefined) {
  return useQuery({
    queryKey: ["engagementNews", me],
    enabled: Boolean(me),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("my_engagement_news");
      if (error) throw error;
      return (data ?? []) as EngagementNews[];
    },
  });
}

export function useMarkEngagementSeen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await getSupabase().rpc("mark_engagement_seen", { p_id: id });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["engagementNews"] }),
  });
}

// ---------------------------------------------------------------------------
// Handover when someone leaves (0057, 3.I)
// ---------------------------------------------------------------------------
export type LeavingPerson = { user_id: string; display_name: string | null; avatar_path: string | null; ends_on: string | null; leaving: boolean; open_cases: number };
export type HandoverCase = { case_id: string; title: string; due_date: string | null; is_assignee: boolean; is_sole_owner: boolean };

export function useOrgLeaving(org: string) {
  return useQuery({
    queryKey: ["orgLeaving", org],
    enabled: Boolean(org),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("org_leaving", { p_org: org });
      if (error) throw error;
      return (data ?? []) as LeavingPerson[];
    },
  });
}

export function useHandoverCases(org: string, user: string) {
  return useQuery({
    queryKey: ["handover", org, user],
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("handover_cases", { p_org: org, p_user: user });
      if (error) throw error;
      return (data ?? []) as HandoverCase[];
    },
  });
}

export function useHandover(org: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (op: { kind: "end"; user: string } | { kind: "case"; caseId: string; from: string; to: string }) => {
      const sb = getSupabase();
      const { data, error } = op.kind === "end"
        ? await sb.rpc("end_membership", { p_org: org, p_user: op.user })
        : await sb.rpc("hand_over_case", { p_org: org, p_case: op.caseId, p_from: op.from, p_to: op.to });
      if (error) throw error;
      return data as number;
    },
    onSettled: () => {
      for (const key of ["handover", "orgLeaving", "orgPeople", "teamLoad", "planningLoad", "inbox"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

/** A company's members, for the system admin (0059) – never their cases. */
export type SysMember = { user_id: string; display_name: string | null; avatar_path: string | null; email: string | null; role: string; employment: "primary" | "secondary" | null; leaving: boolean };

export function useSysOrgMembers(org: string, enabled: boolean) {
  return useQuery({
    queryKey: ["sysOrgMembers", org],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc("sys_org_members", { p_org: org });
      if (error) throw error;
      return (data ?? []) as SysMember[];
    },
  });
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InboxItem } from "@orbicase/shared";
import { getSupabase } from "./supabase/client";

export type InboxTab = "inbox" | "done";
export const inboxKey = (view: InboxTab) => ["inbox", view] as const;
export const caseKey = (id: string) => ["case", id] as const;

/** Inkorgen: läser bara user_inbox_items (JOIN-fritt, avsnitt 3.A). "done" = det jag tryckt E på. */
export function useInbox(view: InboxTab = "inbox") {
  return useQuery({
    queryKey: inboxKey(view),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("user_inbox_items")
        .select("*")
        .eq("inbox_state", view)
        .order("last_activity_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return data;
    },
  });
}

/** Rubrik + Enter → nytt ärende. Raden syns direkt (optimistiskt) och ersätts när databasen svarat. */
export function useCreateCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      // Inget INSERT … RETURNING: klienten väljer id och läser sedan (se policyn på cases).
      const { error } = await getSupabase().from("cases").insert({ id, title });
      if (error) throw error;
    },
    onMutate: async ({ id, title }) => {
      await qc.cancelQueries({ queryKey: inboxKey("inbox") });
      const previous = qc.getQueryData<InboxItem[]>(inboxKey("inbox"));
      const optimistic: InboxItem = {
        user_id: "", case_origin: "", case_id: id, identity_id: null, identity_type: "personal",
        my_role: "owner", owner_org_id: "", org_name: null, case_title: title, case_kind: "case",
        case_status: "open", parent_case_id: null, assignee_id: null, due_date: null, priority: null,
        nearest_project_id: null, project_path: null, subtree_total: 0, subtree_done: 0,
        subtree_waiting: 0, subtree_overdue: 0, subtree_next_due: null, my_remaining_minutes: 0,
        last_message_preview: null, inbox_state: "inbox", is_unread: false, snoozed_until: null,
        last_activity_at: new Date().toISOString(), root_case_id: id, root_title: title, path_titles: [], path_ids: [],
      };
      qc.setQueryData<InboxItem[]>(inboxKey("inbox"), (old) => [optimistic, ...(old ?? [])]);
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(inboxKey("inbox"), ctx.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: inboxKey("inbox") }),
  });
}

/** Ändra min status för en rad (E = klar, läst/oläst). Gäller bara mig. */
export function useUpdateInboxItem() {
  const qc = useQueryClient();
  return useMutation({
    // case_origin kan utelämnas för ärenden i det här systemet (case_id är ett uuid).
    mutationFn: async (v: { case_origin?: string; case_id: string; inbox_state?: "inbox" | "done"; is_unread?: boolean }) => {
      const { case_origin, case_id, ...patch } = v;
      let q = getSupabase().from("user_inbox_items").update(patch).eq("case_id", case_id);
      if (case_origin) q = q.eq("case_origin", case_origin);
      const { error } = await q;
      if (error) throw error;
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["inbox"] });
      const previous = {
        inbox: qc.getQueryData<InboxItem[]>(inboxKey("inbox")),
        done: qc.getQueryData<InboxItem[]>(inboxKey("done")),
      };
      for (const view of ["inbox", "done"] as const) {
        qc.setQueryData<InboxItem[]>(inboxKey(view), (old) =>
          old
            ?.map((r) => (r.case_id === v.case_id ? { ...r, ...v } : r))
            .filter((r) => r.inbox_state === view),
        );
      }
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (!ctx) return;
      qc.setQueryData(inboxKey("inbox"), ctx.previous.inbox);
      qc.setQueryData(inboxKey("done"), ctx.previous.done);
    },
    onSettled: (_d, _e, v) => {
      if (v.inbox_state) qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

export function useCase(id: string) {
  return useQuery({
    queryKey: caseKey(id),
    queryFn: async () => {
      const { data, error } = await getSupabase().from("cases").select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

export const subcasesKey = (id: string) => ["subcases", id] as const;

/** Hela underträdet jag har åtkomst till (alla nivåer, även ärvd åtkomst), i den ordning ärendena skapades. */
export function useSubcases(parentId: string) {
  return useQuery({
    queryKey: subcasesKey(parentId),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("cases")
        .select("id, parent_case_id, ancestor_ids, title, kind, status, assignee_id, due_date, access_mode, created_at")
        .contains("ancestor_ids", [parentId])
        .order("created_at", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return data;
    },
  });
}

/** Sökväg ovanför ärendet. Ärenden utan åtkomst visas bara med rubrik. */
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

/** Underärende: rubrik + Enter. Syns direkt i listan. rootId = ärendet vars träd visas. */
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
        status: "open", assignee_id: null, due_date: null, access_mode: "inherit", created_at: new Date().toISOString(),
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

/** Ändra fält på ärendet (t.ex. status). */
export function useUpdateCase(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: { status?: "open" | "waiting" | "resolved" | "closed"; title?: string }) => {
      const { error } = await getSupabase().from("cases").update(patch).eq("id", id);
      if (error) throw error;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: caseKey(id) });
      qc.invalidateQueries({ queryKey: eventsKey(id) });
      qc.invalidateQueries({ queryKey: ["subcases"] });
      qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

/** Den inloggade användarens id (från sessionen i webbläsaren). */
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

/** Tråden: händelser jag får se (RLS döljer privata inlägg till andra). */
export function useEvents(caseId: string) {
  return useQuery({
    queryKey: eventsKey(caseId),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("case_events")
        .select("id, parent_event_id, actor_id, actor_email, event_type, visible_to_user_ids, content_text, metadata, created_at, edited_at, deleted_at, deleted_by")
        .eq("case_id", caseId)
        .order("created_at", { ascending: true })
        .limit(1000);
      if (error) throw error;
      return data;
    },
  });
}

/** Personerna i ärendet med namn. Raderat konto → is_erased (visas som "Raderad användare"). */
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

/** Skicka ett inlägg. Syns direkt i tråden (optimistiskt). */
export function usePostMessage(caseId: string, myId: string | null | undefined) {
  const qc = useQueryClient();
  type Ev = NonNullable<ReturnType<typeof useEvents>["data"]>[number];
  return useMutation({
    mutationFn: async (v: { id: string; text: string; visibleTo: string[] | null; parentId?: string | null }) => {
      const { error } = await getSupabase().from("case_events").insert({
        id: v.id, case_id: caseId, content_text: v.text, visible_to_user_ids: v.visibleTo,
        parent_event_id: v.parentId ?? null,
      });
      if (error) throw error;
    },
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: eventsKey(caseId) });
      const previous = qc.getQueryData<Ev[]>(eventsKey(caseId));
      const optimistic: Ev = {
        id: v.id, parent_event_id: v.parentId ?? null, actor_id: myId ?? null, actor_email: null, event_type: "message",
        visible_to_user_ids: v.visibleTo, content_text: v.text, metadata: {}, created_at: new Date().toISOString(),
        edited_at: null, deleted_at: null, deleted_by: null,
      };
      qc.setQueryData<Ev[]>(eventsKey(caseId), (old) => [...(old ?? []), optimistic]);
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(eventsKey(caseId), ctx.previous);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      qc.invalidateQueries({ queryKey: topicsKey(caseId) });
      qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

export const topicsKey = (caseId: string) => ["topics", caseId] as const;

/** Ämnenas sammanställning: antal svar, senaste aktivitet, löst, omgjort till underärende. */
export function useTopics(caseId: string) {
  return useQuery({
    queryKey: topicsKey(caseId),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("case_topics")
        .select("topic_event_id, reply_count, last_activity_at, resolved_at, resolved_by, converted_case_id")
        .eq("case_id", caseId);
      if (error) throw error;
      return data;
    },
  });
}

function useTopicAction<V>(caseId: string, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      qc.invalidateQueries({ queryKey: eventsKey(caseId) });
      qc.invalidateQueries({ queryKey: topicsKey(caseId) });
      qc.invalidateQueries({ queryKey: ["subcases"] });
      qc.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}

/** Markera ett ämne som löst eller öppna det igen. */
export function useResolveTopic(caseId: string) {
  return useTopicAction(caseId, async (v: { topicId: string; resolved: boolean }) => {
    const { error } = await getSupabase().rpc("set_topic_resolved", { p_topic: v.topicId, p_resolved: v.resolved });
    if (error) throw error;
  });
}

/** Gör ett ämne till underärende. Returnerar det nya ärendets id. */
export function useConvertTopic(caseId: string) {
  return useTopicAction(caseId, async (v: { topicId: string; title: string }) => {
    const { data, error } = await getSupabase().rpc("topic_to_subcase", { p_topic: v.topicId, p_title: v.title });
    if (error) throw error;
    return data;
  });
}

/** Är jag administratör i organisationen (för ta bort andras inlägg, historik och radera permanent)? */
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

/** Tidigare versioner av ett inlägg som jag får se (RLS: författare, administratör, eller ändrat efter 15 min). */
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
    },
  });
}

export function useEditEvent(caseId: string) {
  return useEventAction(caseId, async (v: { eventId: string; text: string }) => {
    const { error } = await getSupabase().rpc("edit_event", { p_event: v.eventId, p_text: v.text });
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
// Anmäl inlägg (3.B). Administratören ser bara anmälda inlägg, aldrig ärendet.
// ---------------------------------------------------------------------------

/** Inlägg i ärendet som jag har en öppen anmälan på. */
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

/** Antal anmälda inlägg som väntar på mig som administratör (0 om jag inte är administratör). */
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
  author_name: string;
  content_text: string | null;
  written_at: string;
  edited_at: string | null;
  reports: { reason: string; at: string; by: string }[];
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

/** Administratören hanterar en anmälan: ta bort inlägget, radera permanent eller avvisa. */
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

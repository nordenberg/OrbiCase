/**
 * Live updates – our own small interface (section 2): the app only knows channels and parts,
 * never the transport. Today Supabase Realtime Broadcast (apps/web/src/lib/live.ts); it can be
 * replaced by our own WebSocket/SSE without touching the rest of the app.
 *
 * A message is only a nudge – "this part changed" – never content. The app refetches the part
 * through RLS, so a message can never show anyone something they could not already read.
 * The channels and parts match migration 0027.
 */

export const LIVE_PARTS = ["case", "thread", "people", "files", "subcases", "inbox"] as const;
export type LivePart = (typeof LIVE_PARTS)[number];

export const caseChannel = (caseId: string) => `case:${caseId}`;
export const userChannel = (userId: string) => `user:${userId}`;

/** The part a message is about, or null for anything we do not recognise. */
export function livePart(payload: unknown): LivePart | null {
  const part = (payload as { part?: unknown } | null)?.part;
  return typeof part === "string" && (LIVE_PARTS as readonly string[]).includes(part) ? (part as LivePart) : null;
}

export interface LiveTransport {
  /**
   * Listen on a channel. onChange gets each part that changed; onResync is called when the
   * connection came back after a break (messages may have been missed: refetch everything).
   * Returns a function that stops listening.
   */
  subscribe(channel: string, handlers: { onChange: (part: LivePart) => void; onResync: () => void }): () => void;
}

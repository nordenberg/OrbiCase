// region-relay – flyttar region_outbox till andra regioner.
//
// Samma funktion deployas i varje regionprojekt.
//   POST /region-relay/push     – anropas av pg_cron i den egna regionen: skickar väntande meddelanden
//   POST /region-relay/receive  – anropas av andra regioners relay: tillämpar en batch lokalt
//
// Secrets per projekt:
//   REGION         = "eu-north-1" | "us-east-1"
//   REGION_PEERS   = {"us-east-1": "https://<us-ref>.supabase.co/functions/v1/region-relay"}
//   RELAY_SECRET   = gemensam hemlighet mellan regionerna (även cron använder den)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY sätts automatiskt av Supabase.
//
// Ingen service role-nyckel lämnar sitt projekt: mottagaren tillämpar med sin egen.
// Deploya med --no-verify-jwt; autentisering sker med RELAY_SECRET.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SELF = Deno.env.get("REGION");
const PEERS: Record<string, string> = JSON.parse(Deno.env.get("REGION_PEERS") ?? "{}");
const RELAY_SECRET = Deno.env.get("RELAY_SECRET");
const BATCH_SIZE = 500;
const MAX_ROUNDS = 10; // max 5 000 meddelanden per region och anrop

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

type OutboxRow = { id: number; kind: string; payload: unknown };

function authorized(req: Request): boolean {
  if (!RELAY_SECRET) return false;
  const header = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${RELAY_SECRET}`;
  if (header.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < header.length; i++) diff |= header.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function pushTo(region: string, url: string): Promise<number | string> {
  let sent = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { data, error } = await db.rpc("fetch_region_outbox", { p_target: region, p_limit: BATCH_SIZE });
    if (error) return `fetch: ${error.message}`;
    const rows = (data ?? []) as OutboxRow[];
    if (rows.length === 0) break;
    const ids = rows.map((r) => r.id);

    let failure: string | null = null;
    try {
      const res = await fetch(`${url}/receive`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${RELAY_SECRET}` },
        body: JSON.stringify({ source: SELF, messages: rows }),
      });
      if (!res.ok) failure = `receive ${res.status}: ${(await res.text()).slice(0, 500)}`;
    } catch (e) {
      failure = `receive: ${e instanceof Error ? e.message : String(e)}`;
    }

    // Vid fel: markera försöket och sluta – ordningen per mottagare måste bevaras.
    const { error: markError } = await db.rpc("mark_region_outbox", { p_ids: ids, p_error: failure });
    if (failure) return failure;
    if (markError) return `mark: ${markError.message}`;
    sent += rows.length;
    if (rows.length < BATCH_SIZE) break;
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !authorized(req)) {
    return new Response("forbidden", { status: 403 });
  }
  if (!SELF) return new Response("REGION saknas", { status: 500 });

  const path = new URL(req.url).pathname;

  if (path.endsWith("/receive")) {
    const body = await req.json() as { source?: string; messages?: unknown[] };
    if (!body.source || body.source === SELF || !Array.isArray(body.messages)) {
      return new Response("bad request", { status: 400 });
    }
    const { data, error } = await db.rpc("apply_region_batch", {
      p_source: body.source,
      p_messages: body.messages,
    });
    if (error) return new Response(error.message, { status: 500 });
    return Response.json({ applied: data });
  }

  if (path.endsWith("/push")) {
    const result: Record<string, number | string> = {};
    for (const [region, url] of Object.entries(PEERS)) {
      if (region !== SELF) result[region] = await pushTo(region, url);
    }
    return Response.json(result);
  }

  return new Response("not found", { status: 404 });
});

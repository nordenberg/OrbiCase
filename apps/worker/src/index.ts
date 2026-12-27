// apps/worker – asynchronous work outside requests (section 2, principle 2). Today: notifications and
// engagements that have reached their end date (0057, at most once an hour).
// Run: pnpm worker (reads SUPABASE_DB_URL from the root .env). Hosting is not decided yet (section 4).
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import dotenv from "dotenv";
import pg from "pg";
import { fileMailer } from "./mailer";
import { expandOutbox, sendDue } from "./notifications";

const root = fileURLToPath(new URL("../../../", import.meta.url));
dotenv.config({ path: `${root}.env`, quiet: true });

const DB_URL = process.env.WORKER_DATABASE_URL ?? process.env.SUPABASE_DB_URL;
const APP_URL = process.env.APP_URL ?? "http://localhost:3000";
const INTERVAL_MS = Number(process.env.WORKER_INTERVAL_MS ?? 15_000);
if (!DB_URL) {
  console.error("WORKER_DATABASE_URL or SUPABASE_DB_URL is missing");
  process.exit(1);
}

const local = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
const pool = new pg.Pool({ connectionString: DB_URL, max: 4, ssl: local ? false : { rejectUnauthorized: false } });
const mailer = fileMailer(fileURLToPath(new URL("../.mail/", import.meta.url)));

const ENDED_EVERY_MS = 60 * 60 * 1000;
let endedAt = 0;
let running = true;
const stop = () => { running = false; };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

console.log(`[worker] started – every ${INTERVAL_MS / 1000} s, emails to apps/worker/.mail (no sending domain yet)`);
while (running) {
  try {
    const expanded = await expandOutbox(pool);
    const sent = await sendDue(pool, mailer, { appUrl: APP_URL });
    if (expanded || sent) console.log(`[worker] outbox ${expanded}, emails ${sent}`);
    if (Date.now() - endedAt > ENDED_EVERY_MS) {
      endedAt = Date.now();
      const { rows } = await pool.query<{ n: number }>("select public.process_ended_engagements() as n");
      if (rows[0]?.n) console.log(`[worker] ended engagements ${rows[0].n}`);
    }
  } catch (e) {
    console.error("[worker] round failed:", e instanceof Error ? e.message : e);
  }
  if (running) await sleep(INTERVAL_MS);
}
await pool.end();
console.log("[worker] stopped");

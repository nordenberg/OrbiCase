// Notifications (migration 0028, decision 2026-12-25): expand the outbox into one row per
// recipient, then send each person one email with what is due. Who may receive what is decided
// in the database (notification_recipients); this file only moves and composes.
import type pg from "pg";
import { composeDigest, type DigestRow } from "./digest";
import type { Mailer } from "./mailer";

/** Turns outbox rows into notifications (one per recipient). Returns how many outbox rows were done. */
export async function expandOutbox(pool: pg.Pool, limit = 500): Promise<number> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    // SKIP LOCKED: several workers can run side by side without taking the same rows.
    const { rows } = await c.query<{ id: string }>(
      "select id from notify_outbox order by id limit $1 for update skip locked", [limit]);
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      await c.query(
        `insert into notifications (user_id, case_id, kind, event_id, actor_id, created_at)
         select r, o.case_id, o.kind, o.event_id, o.actor_id, o.created_at
           from notify_outbox o cross join lateral notification_recipients(o.id) r
          where o.id = any ($1::bigint[])
         on conflict do nothing`, [ids]);
      await c.query("delete from notify_outbox where id = any ($1::bigint[])", [ids]);
    }
    await c.query("commit");
    return rows.length;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

/** Sends one email to each person whose notifications are due. Returns how many emails were sent. */
export async function sendDue(pool: pg.Pool, mailer: Mailer, opts: { appUrl: string }): Promise<number> {
  const { rows: due } = await pool.query<{ user_id: string }>("select notifications_due() as user_id");
  let sent = 0;
  for (const { user_id } of due) {
    if (await sendTo(pool, mailer, user_id, opts)) sent++;
  }
  return sent;
}

export async function sendTo(pool: pg.Pool, mailer: Mailer, userId: string, opts: { appUrl: string }): Promise<boolean> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const locked = await c.query<{ id: string }>(
      `select id from notifications where user_id = $1 and sent_at is null and skipped_at is null
        for update skip locked`, [userId]);
    const ids = locked.rows.map((r) => r.id);
    if (!ids.length) { // another worker has them
      await c.query("commit");
      return false;
    }
    const { rows } = await c.query<DigestRow>(
      "select * from notification_digest($1) where id = any ($2::bigint[])", [userId, ids]);
    const { rows: [loc] } = await c.query<{ locale: string | null }>("select user_locale($1) as locale", [userId]);
    const mail = composeDigest(rows, { locale: loc?.locale ?? null, appUrl: opts.appUrl });

    // Posts deleted since, or nowhere to send: nothing to do for those.
    const included = new Set(mail ? rows.map((r) => r.id) : []);
    const dropped = ids.filter((id) => !included.has(id));
    if (dropped.length) {
      await c.query("update notifications set skipped_at = now() where id = any ($1::bigint[])", [dropped]);
    }
    if (!mail) {
      await c.query("commit");
      return false;
    }
    try {
      await mailer.send(mail);
    } catch (e) {
      // Kept for a retry with backoff (notifications_due); gives up after 5 attempts.
      await c.query("update notifications set attempts = attempts + 1, last_attempt_at = now() where id = any ($1::bigint[])",
        [[...included]]);
      await c.query("commit");
      console.error(`[notify] send failed for ${userId}:`, e instanceof Error ? e.message : e);
      return false;
    }
    await c.query("update notifications set sent_at = now() where id = any ($1::bigint[])", [[...included]]);
    await c.query("commit");
    return true;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

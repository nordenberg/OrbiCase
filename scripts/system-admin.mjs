// System admin (0040): the role is granted only here, directly in the database (.env), never from the app.
//   pnpm sysadmin:grant   – makes the account a system admin
//   pnpm sysadmin:revoke  – takes the role back
//   pnpm sysadmin:list    – who has it (names only)
//
// The account: SYSTEM_ADMIN_EMAIL, else the oldest account that is not a demo account.
import "dotenv/config";
import pg from "pg";

const DB_URL = process.env.SUPABASE_DB_URL;
if (!DB_URL) {
  console.error("SUPABASE_DB_URL is missing in .env");
  process.exit(1);
}
const LOCAL = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);

const cmd = process.argv[2];
if (!["grant", "revoke", "list"].includes(cmd)) {
  console.error("Usage: node scripts/system-admin.mjs grant|revoke|list");
  process.exit(1);
}

const db = new pg.Client({ connectionString: DB_URL, ssl: LOCAL ? false : { rejectUnauthorized: false } });
await db.connect();
try {
  if (cmd === "list") {
    const r = await db.query(`select coalesce(p.display_name, '(no name)') as name, s.granted_at::date::text as since
                                from system_admins s left join user_preferences p on p.user_id = s.user_id order by s.granted_at`);
    for (const x of r.rows) console.log(`${x.name} (since ${x.since})`);
    if (!r.rows.length) console.log("No system admins.");
  } else {
    const r = process.env.SYSTEM_ADMIN_EMAIL
      ? await db.query("select id from auth.users where lower(email) = lower($1)", [process.env.SYSTEM_ADMIN_EMAIL])
      : await db.query("select id from auth.users where email not like 'demo-%@example.com' order by created_at limit 1");
    const id = r.rows[0]?.id;
    if (!id) throw new Error("No account found");
    if (cmd === "grant") await db.query("insert into system_admins (user_id) values ($1) on conflict do nothing", [id]);
    else await db.query("delete from system_admins where user_id = $1", [id]);
    console.log(cmd === "grant" ? "System admin granted." : "System admin revoked.");
  }
} finally {
  await db.end();
}

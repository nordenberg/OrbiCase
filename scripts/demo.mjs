// Example data for trying the team planning (3.H), in the development database (.env).
//   pnpm demo:create  – Demo Konsult AB (Anna full time, Bo 80 %, Cecilia lent 40 % to Demo Kund AB)
//                       with cases; the admin (below) becomes admin of both (demo organizations, 0040)
//   pnpm demo:remove  – removes all of it again: the demo users, both organizations and their cases
//
// The admin: DEMO_ADMIN_EMAIL, else the oldest account that is not a demo account. Their own
// organization is kept as before (the demo organizations do not become it).
// Demo accounts cannot sign in (no password); they exist to be planned.
import "dotenv/config";
import pg from "pg";

const DB_URL = process.env.SUPABASE_DB_URL;
if (!DB_URL) {
  console.error("SUPABASE_DB_URL is missing in .env");
  process.exit(1);
}
const LOCAL = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);
const DEMO_EMAIL = "demo-%@example.com";
const ORGS = { firm: "demo-konsult-ab", customer: "demo-kund-ab" };

const PEOPLE = [
  { key: "anna", name: "Anna Andersson (demo)" },
  { key: "bo", name: "Bo Berg (demo)" },
  { key: "cecilia", name: "Cecilia Carlsson (demo)" },
];

// Projects: [key, org, title]
const PROJECTS = [
  ["portal", "firm", "Kundportal"],
  ["release", "firm", "Release 2"],
  ["infra", "firm", "Drift och säkerhet"],
  ["economy", "customer", "Nytt ekonomisystem"],
];

// [project (null = no project), person, title, deadline in working days from today, effective hours left, priority]
const CASES = [
  ["portal", "anna", "Kravspecifikation kundportal", 4, 18, 1],
  ["portal", "cecilia", "Offert till ny kund", 3, 6, 1],
  ["portal", "bo", "Inloggning och behörigheter", 9, 10, null],
  ["release", "anna", "Testplan release 2", 12, 20, 2],
  ["release", "anna", "Dokumentation API", 15, 10, null],
  ["release", "cecilia", "Utbildning för support", 6, 10, null],
  ["infra", "bo", "Uppgradera servrar", 5, 8, 2],
  ["infra", "bo", "Säkerhetsgenomgång", 10, 12, null],
  [null, "anna", "Workshop: förberedelser", 7, 6, null],
  [null, "bo", "Budgetunderlag 2027", 14, 6, 3],
  ["economy", "cecilia", "Rapport till styrgruppen", 4, 6, 1],
  ["economy", "cecilia", "Integration ekonomisystem", 8, 16, null],
];

async function main(cmd) {
  const db = new pg.Client({ connectionString: DB_URL, ssl: LOCAL ? false : { rejectUnauthorized: false } });
  await db.connect();
  try {
    await db.query("begin");
    const admin = await findAdmin(db);
    await remove(db, admin);
    if (cmd === "create") await create(db, admin);
    await db.query("commit");
    console.log(cmd === "create" ? "Demo data created." : "Demo data removed.");
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    await db.end();
  }
}

async function findAdmin(db) {
  const r = process.env.DEMO_ADMIN_EMAIL
    ? await db.query("select id from auth.users where lower(email) = lower($1)", [process.env.DEMO_ADMIN_EMAIL])
    : await db.query("select id from auth.users where email not like $1 order by created_at limit 1", [DEMO_EMAIL]);
  if (!r.rows[0]) throw new Error("No admin account found");
  return r.rows[0].id;
}

async function remove(db, admin) {
  await db.query("delete from organizations where slug = any($1)", [Object.values(ORGS)]);
  await db.query("delete from auth.users where email like $1", [DEMO_EMAIL]);
  // Back to the default own organization if the demo set it (the default is the same then).
  await db.query(`update user_preferences p set home_org_id = null
                   where p.user_id = $1 and p.home_org_id = (select o.id from organizations o join organization_members m on m.org_id = o.id
                                                             where m.user_id = $1 and o.org_type = 'personal' limit 1)`, [admin]);
}

async function create(db, admin) {
  // Keep the admin's own organization as it is: without a choice the demo firm would become it.
  await db.query(`update user_preferences set home_org_id = own_org($1) where user_id = $1 and home_org_id is null`, [admin]);

  const org = {};
  for (const [key, slug, name] of [["firm", ORGS.firm, "Demo Konsult AB"], ["customer", ORGS.customer, "Demo Kund AB"]]) {
    // Demo organizations (0040): the system admin administers them without belonging to them.
    org[key] = (await db.query("insert into organizations (name, slug, plan_tier, is_demo) values ($1, $2, 'growth', true) returning id", [name, slug])).rows[0].id;
    await db.query("insert into organization_members (org_id, user_id, role) values ($1, $2, 'admin')", [org[key], admin]);
  }

  const user = {};
  for (const p of PEOPLE) {
    user[p.key] = (await db.query(
      `insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_user_meta_data)
       values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, now(), $2)
       returning id`, [`demo-${p.key}@example.com`, JSON.stringify({ full_name: p.name, demo: true })])).rows[0].id;
    await db.query("insert into organization_members (org_id, user_id, role) values ($1, $2, 'member')", [org.firm, user[p.key]]);
  }
  // Cecilia also belongs to the customer, which makes it a customer for her.
  await db.query("insert into organization_members (org_id, user_id, role) values ($1, $2, 'member')", [org.customer, user.cecilia]);

  // Bo works 80 %: Fridays off.
  await db.query(`insert into work_cycles (user_id, weeks, week1_start, updated_by) values ($1, 1, date_trunc('week', current_date)::date, $2)`, [user.bo, admin]);
  await db.query(`insert into work_cycle_days (user_id, week_no, weekday, minutes)
                  select $1, 1, d, case when d <= 4 then 480 else 0 end from generate_series(1, 7) d`, [user.bo]);
  // Anna is on vacation three days in the middle.
  await db.query(`insert into user_days_off (user_id, day, minutes, kind, note, created_by)
                  select $1, d::date, 0, 'vacation', null, $2
                    from generate_series(add_working_days(current_date, 8), add_working_days(current_date, 10), interval '1 day') d`,
                 [user.anna, admin]);

  // Cecilia is lent out 40 %: Monday and Tuesday at the customer, accepted by both.
  await db.query(`insert into engagements (user_id, org_id, starts_on, ends_on, weeks, week1_start, minutes,
                                           proposed_side, proposed_by, accepted_at, accepted_by)
                  values ($1, $2, current_date, null, 1, date_trunc('week', current_date)::date,
                          array[480, 480, 0, 0, 0, 0, 0]::smallint[], 'org', $3, now(), $1)`, [user.cecilia, org.customer, admin]);

  const project = {};
  for (const [key, o, title] of PROJECTS) {
    project[key] = { org: o, id: (await db.query(
      `insert into cases (owner_org_id, title, kind, access_mode, created_by) values ($1, $2, 'project', 'org', $3) returning id`,
      [org[o], title, o === "firm" ? user.anna : user.cecilia])).rows[0].id };
  }
  for (const [p, who, title, days, hours, prio] of CASES) {
    await db.query(
      `insert into cases (owner_org_id, parent_case_id, title, access_mode, assignee_id, due_date, remaining_minutes, priority, created_by)
       values ($1, $2, $3, 'inherit', $4, add_working_days(current_date, $5), $6, $7, $4)`,
      [org[p ? project[p].org : "firm"], p ? project[p].id : null, title, user[who], days, hours * 60, prio]);
  }
}

const cmd = process.argv[2];
if (cmd !== "create" && cmd !== "remove") {
  console.error("Usage: node scripts/demo.mjs create|remove");
  process.exit(1);
}
await main(cmd);

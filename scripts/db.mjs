// Database tooling without Docker: runs against the Supabase project in SUPABASE_DB_URL (.env).
//   pnpm db:check  – dry run: pending migrations + all tests, rolled back
//   pnpm db:push   – apply new migrations + set region_config
//   pnpm db:test   – run the pgTAP tests in supabase/tests (each file in a rolled-back transaction)
//   pnpm db:types  – generate TypeScript types into packages/shared
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "dotenv/config";
import pg from "pg";

const DB_URL = process.env.SUPABASE_DB_URL;
const REGION = process.env.REGION ?? "eu-north-1";
if (!DB_URL) {
  console.error("SUPABASE_DB_URL is missing in .env");
  process.exit(1);
}

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function supabase(args, opts = {}) {
  const r = spawnSync("pnpm", ["exec", "supabase", ...args], {
    cwd: root, shell: true, encoding: "utf8", ...opts,
  });
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    process.exit(r.status ?? 1);
  }
  return r.stdout;
}

// A local database (CI: supabase start) has no TLS; the hosted project always does.
const LOCAL = /@(localhost|127\.0\.0\.1)[:/]/.test(DB_URL);

async function withClient(fn) {
  const client = new pg.Client({ connectionString: DB_URL, ssl: LOCAL ? false : { rejectUnauthorized: false } });
  await client.connect();
  try { return await fn(client); } finally { await client.end(); }
}

async function push() {
  const out = supabase(["db", "push", `--remote=${JSON.stringify(DB_URL)}`, "--yes"], { stdio: "inherit" });
  await withClient(async (c) => {
    await c.query(
      "insert into public.region_config (region) values ($1) on conflict (id) do nothing", [REGION]);
    const { rows } = await c.query("select region from public.region_config");
    console.log("region_config:", rows[0]?.region);
  });
  return out;
}

// Run all test files. Each file runs in a savepoint (inside an outer transaction)
// that is rolled back – nothing is left in the database.
async function runTests(c) {
  const dir = join(root, "supabase", "tests");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  let failed = 0, passed = 0;
  await c.query("create extension if not exists pgtap with schema extensions");
  for (const f of files) {
    const sql = readFileSync(join(dir, f), "utf8");
    const lines = [];
    await c.query("savepoint test_file");
    try {
      await c.query("set local search_path = public, extensions");
      const res = await c.query(sql);
      for (const r of [res].flat()) {
        for (const row of r.rows ?? []) {
          const v = Object.values(row)[0];
          if (typeof v === "string") lines.push(...v.split("\n"));
        }
      }
    } catch (e) {
      lines.push(`not ok - ERROR in ${f}: ${e.message}${e.where ? ` (${e.where})` : ""}`);
    } finally {
      await c.query("rollback to savepoint test_file");
    }
    const bad = lines.filter((l) => /^\s*not ok/.test(l) || /^# Looks like/.test(l));
    const ok = lines.filter((l) => /^\s*ok /.test(l)).length;
    passed += ok;
    failed += bad.length;
    console.log(`${bad.length ? "✗" : "✓"} ${f}  (${ok} ok${bad.length ? `, ${bad.length} failed` : ""})`);
    for (const l of lines.filter((l) => /not ok|^#/.test(l))) console.log("    " + l);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  return failed;
}

async function test() {
  const failed = await withClient(async (c) => {
    await c.query("begin");
    try {
      // A fresh database (CI) has no region yet; inside the rolled-back transaction it is harmless.
      await c.query(
        "insert into public.region_config (region) values ($1) on conflict (id) do nothing", [REGION]);
      return await runTests(c);
    } finally { await c.query("rollback"); }
  });
  process.exit(failed ? 1 : 0);
}

// Dry run: apply migrations not yet applied + run the tests, all in one
// transaction that is rolled back. Used before `push`.
async function check() {
  const failed = await withClient(async (c) => {
    const applied = new Set(
      (await c.query(
        "select version from supabase_migrations.schema_migrations").catch(() => ({ rows: [] }))
      ).rows.map((r) => r.version));
    const dir = join(root, "supabase", "migrations");
    const pending = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
      .filter((f) => !applied.has(f.split("_")[0]));
    await c.query("begin");
    try {
      for (const f of pending) {
        try {
          await c.query(readFileSync(join(dir, f), "utf8"));
          console.log(`✓ migration ${f}`);
        } catch (e) {
          console.log(`✗ migration ${f}: ${e.message}${e.where ? ` (${e.where})` : ""}${e.position ? ` [tecken ${e.position}]` : ""}`);
          return 1;
        }
      }
      await c.query(
        "insert into public.region_config (region) values ($1) on conflict (id) do nothing", [REGION]);
      return await runTests(c);
    } finally {
      await c.query("rollback");
    }
  });
  process.exit(failed ? 1 : 0);
}

function types() {
  const out = supabase(["gen", "types", "--lang=typescript", "--schema=public", `--remote=${JSON.stringify(DB_URL)}`]);
  writeFileSync(join(root, "packages", "shared", "src", "database.types.ts"), out);
  console.log("Wrote packages/shared/src/database.types.ts");
}

const cmd = process.argv[2];
if (cmd === "push") await push();
else if (cmd === "test") await test();
else if (cmd === "check") await check();
else if (cmd === "types") types();
else { console.error("Unknown command:", cmd); process.exit(1); }

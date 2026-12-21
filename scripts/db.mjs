// Databasverktyg utan Docker: kör mot Supabase-projektet i SUPABASE_DB_URL (.env).
//   pnpm db:push   – lägg in nya migrationer + sätt region_config
//   pnpm db:test   – kör pgTAP-testerna i supabase/tests (varje fil i en transaktion som rullas tillbaka)
//   pnpm db:types  – generera TypeScript-typer till packages/shared
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "dotenv/config";
import pg from "pg";

const DB_URL = process.env.SUPABASE_DB_URL;
const REGION = process.env.REGION ?? "eu-north-1";
if (!DB_URL) {
  console.error("SUPABASE_DB_URL saknas i .env");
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

async function withClient(fn) {
  const client = new pg.Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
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

// Kör alla testfiler. Varje fil körs i en savepoint (inuti en yttre transaktion)
// som rullas tillbaka – inget blir kvar i databasen.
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
      lines.push(`not ok - FEL i ${f}: ${e.message}${e.where ? ` (${e.where})` : ""}`);
    } finally {
      await c.query("rollback to savepoint test_file");
    }
    const bad = lines.filter((l) => /^\s*not ok/.test(l) || /^# Looks like/.test(l));
    const ok = lines.filter((l) => /^\s*ok /.test(l)).length;
    passed += ok;
    failed += bad.length;
    console.log(`${bad.length ? "✗" : "✓"} ${f}  (${ok} ok${bad.length ? `, ${bad.length} fel` : ""})`);
    for (const l of lines.filter((l) => /not ok|^#/.test(l))) console.log("    " + l);
  }
  console.log(`\n${passed} godkända, ${failed} fel`);
  return failed;
}

async function test() {
  const failed = await withClient(async (c) => {
    await c.query("begin");
    try { return await runTests(c); } finally { await c.query("rollback"); }
  });
  process.exit(failed ? 1 : 0);
}

// Provkör: lägg in migrationer som inte redan finns + kör testerna, allt i en
// transaktion som rullas tillbaka. Används innan `push`.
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
  console.log("Skrev packages/shared/src/database.types.ts");
}

const cmd = process.argv[2];
if (cmd === "push") await push();
else if (cmd === "test") await test();
else if (cmd === "check") await check();
else if (cmd === "types") types();
else { console.error("Okänt kommando:", cmd); process.exit(1); }

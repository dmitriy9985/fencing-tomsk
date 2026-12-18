import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const sql = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
const admin = "00000000-0000-0000-0000-000000000001";
const ordinary = "00000000-0000-0000-0000-000000000002";

test("partners are shared across events while draft links, non-admin writes and destructive deletes stay protected", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users (id uuid primary key);
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant select, insert on storage.objects to anon, authenticated;
  `);
  for (const file of ["setup.sql", "site-admin-extension.sql"]) await db.exec(await sql(file));
  await db.exec(`
    insert into auth.users values ('${admin}'), ('${ordinary}');
    insert into public.admin_users(user_id) values ('${admin}');
    insert into public.competition_events(id, title, start_date, published)
    values (8, 'Архив', '2025-11-28', true), (9, 'Действующий', '2027-01-30', true),
           (10, 'Черновик', '2027-03-20', false);
  `);
  const original = (await db.query("table competition_events")).rows;
  await db.exec(await sql("competition-partners.sql"));

  async function as(role, user, action) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
    await db.exec("set role " + role);
    try { return await action(); } finally { await db.exec("reset role"); }
  }

  const edit = action => as("authenticated", admin, action);
  const publicRead = action => as("anon", null, action);
  async function save(id, name, path, events, order = 0) {
    const { rows } = await db.query("select save_competition_partner($1,$2,$3,$4,$5,$6) as id",
      [id, name, path, null, order, events]);
    return rows[0].id;
  }
  const linkRows = () => db.query("select event_id, partner_id from competition_event_partners order by event_id, partner_id");
  const names = () => db.query("select name from competition_partners order by sort_order, id");
  const upload = () => db.exec("insert into storage.objects values ('partner-logos')");

  await assert.rejects(publicRead(() => save(null, "Закрыто", "admin/logos/0.png", [])), { code: "42501" });
  await assert.rejects(as("authenticated", ordinary, () => save(null, "Закрыто", "admin/logos/0.png", [])), { code: "42501" });
  await assert.rejects(as("authenticated", ordinary, () => db.exec(
    "insert into competition_partners (name,logo_path) values ('Закрыто','admin/logos/0.png')"
  )), { code: "42501" });
  await assert.rejects(publicRead(upload), { code: "42501" });
  await assert.rejects(as("authenticated", ordinary, upload), { code: "42501" });
  await edit(upload);

  const first = await edit(() => save(null, "Общий", "admin/logos/1.png", [8, 8, 9], 10));
  const second = await edit(() => save(null, "Архивный", "admin/logos/2.png", [8]));
  const draft = await edit(() => save(null, "Закрытый", "admin/logos/3.png", [10]));
  assert.deepEqual((await publicRead(names)).rows, [{ name: "Архивный" }, { name: "Общий" }]);
  assert.deepEqual((await publicRead(linkRows)).rows, [
    { event_id: 8, partner_id: first }, { event_id: 8, partner_id: second }, { event_id: 9, partner_id: first }
  ]);
  assert.equal((await edit(linkRows)).rows.length, 4);
  await assert.rejects(edit(() => save(first, "Не сохранится", "admin/logos/1.png", [999])), { code: "23503" });
  assert.equal((await publicRead(linkRows)).rows.length, 3);
  assert.deepEqual((await publicRead(names)).rows, [{ name: "Архивный" }, { name: "Общий" }]);
  await assert.rejects(edit(() => db.query("delete from competition_partners where id=$1", [first])), error => ["23001", "23503"].includes(error.code));
  await edit(() => save(draft, "Закрытый", "admin/logos/3.png", []));
  await edit(() => db.query("delete from competition_partners where id=$1", [draft]));
  assert.deepEqual((await db.query("table competition_events")).rows, original);
});

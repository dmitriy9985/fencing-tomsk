import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const sql = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
const admin = "00000000-0000-0000-0000-000000000001";

test("album event reference is optional, preserves existing rows and leaves album RLS in effect", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users (id uuid primary key);
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text);
  `);
  for (const file of ["setup.sql", "site-admin-extension.sql"]) await db.exec(await sql(file));
  await db.exec(`
    insert into auth.users values ('${admin}');
    insert into public.admin_users(user_id) values ('${admin}');
    insert into public.competition_events(id, title, start_date, published) values (8, 'СФО', '2026-11-28', true);
    insert into public.gallery_albums(id, title, published) values (4, 'Альбом СФО', true);
    insert into public.gallery_photos(album_id, image_url) values (4, '/images/gallery/sfo.webp');
  `);
  const photosBefore = (await db.query("select * from gallery_photos")).rows;
  await db.exec(await sql("gallery-event-link.sql"));
  assert.deepEqual((await db.query("select id,event_id from gallery_albums")).rows, [{ id: 4, event_id: null }]);
  assert.deepEqual((await db.query("select * from gallery_photos")).rows, photosBefore);
  await db.exec("set role anon");
  await assert.rejects(db.query("update gallery_albums set event_id=8 where id=4"), /permission denied/);
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  await db.exec("set role authenticated");
  await db.exec(`
    update gallery_albums set event_id=8 where id=4;
    insert into gallery_albums(id,title,published) values (5,'Без связи',true);
    insert into gallery_albums(id,title,event_id,published) values (6,'Связанный черновик',8,false);
  `);
  await assert.rejects(db.query("update gallery_albums set event_id=99 where id=4"), /foreign key/);
  await db.exec("reset role; set role anon");
  assert.deepEqual((await db.query("select id,event_id from gallery_albums order by id")).rows, [
    { id: 4, event_id: 8 }, { id: 5, event_id: null }
  ]);
  await db.exec("reset role; delete from competition_events where id=8");
  assert.deepEqual((await db.query("select id,event_id from gallery_albums order by id")).rows, [
    { id: 4, event_id: null }, { id: 5, event_id: null }, { id: 6, event_id: null }
  ]);
  assert.deepEqual((await db.query("select * from gallery_photos")).rows, photosBefore);
});

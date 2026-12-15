import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("cover positions are optional, validated and independent of image URLs", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create table public.news(id bigint primary key, image_url text);
    create table public.gallery_photos(id bigint primary key, image_url text, sort_order integer);
    alter table public.news enable row level security;
    alter table public.gallery_photos enable row level security;
    grant select on public.news, public.gallery_photos to anon;
    create policy public_news on public.news for select to anon using (true);
    create policy public_photos on public.gallery_photos for select to anon using (true);
    insert into public.news values (1,'old');
    insert into public.gallery_photos values (2,'old',0);
  `);
  await db.exec(await readFile(new URL("../supabase/cover-position.sql", import.meta.url), "utf8"));
  for (const [table, id] of [["news",1],["gallery_photos",2]]) {
    const read = async () => (await db.query(`select image_url,cover_position from ${table} where id=$1`, [id])).rows[0];
    assert.deepEqual(await read(), {image_url:"old",cover_position:null});
    for (const literal of ["{}", "{50}", "{50,NULL}", "{0,101}", "{{50,50}}"]) {
      await assert.rejects(db.query(`update ${table} set cover_position=$1`, [literal]), {code:"23514"});
    }
    await db.query(`update ${table} set cover_position=$1`, ["{12,68}"]);
    await db.exec("set role anon");
    assert.deepEqual(await read(), {image_url:"old",cover_position:[12,68]});
    await assert.rejects(db.exec(`update ${table} set cover_position=null`), {code:"42501"});
    await db.exec("reset role");
    await db.exec(`update ${table} set cover_position=null`);
    assert.deepEqual(await read(), {image_url:"old",cover_position:null});
  }
});

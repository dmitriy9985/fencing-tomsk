import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");

test("migration preserves legacy bytes; block/media save is atomic and private until published", async t => {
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
    create table storage.objects (bucket_id text, name text);
  `);
  const load = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
  for (const migration of ["setup.sql", "site-admin-extension.sql", "news-multiple-photos.sql", "cover-position.sql"]) await db.exec(await load(migration));
  const owner = "20000000-0000-4000-8000-000000000001";
  const nonAdmin = "20000000-0000-4000-8000-000000000002";
  await db.query("insert into auth.users values($1),($2)",[owner,nonAdmin]);
  await db.query("insert into public.admin_users values($1)",[owner]);
  const legacy = (await db.query("insert into news(title,date,summary,content,published,cover_position) values('Old legacy','2026-10-10','Short','# Existing **markdown**',true,ARRAY[4,97]::smallint[]) returning id")).rows[0].id;
  await db.query("insert into news_photos(news_id,image_url,image_path,caption) values($1,'https://example.test/old.jpg','old.jpg','Original caption')",[legacy]);
  const snapshot = () => db.query(
    "select (select jsonb_agg(to_jsonb(n)-'content_blocks' order by id) from news n) as news, (select jsonb_agg(to_jsonb(p) order by id) from news_photos p) as photos"
  ).then(r => r.rows[0]);
  const initial = await snapshot();
  const sql = await load("news-blocks.sql");
  await db.exec(sql);
  await db.exec(sql);
  assert.deepEqual(await snapshot(), initial);
  assert.equal((await db.query("select content_blocks from news where id=$1",[legacy])).rows[0].content_blocks,null);

  const as = async (role,user,action) => {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||""]);
    await db.exec("set role "+role);
    try {return await action();}finally{await db.exec("reset role");}
  };
  const editor = action => as("authenticated", owner, action);
  const api = "https://fixture-project.supabase.co/storage/v1/object/public/news-images/";
  const cover = owner+"/20261221-cover.webp";
  const first = owner+"/additional/20261221-first.jpg";
  const second = owner+"/additional/20261221-second.png";
  const payload = { title:"Тестовая новость", date:"2026-12-20", summary:"Вводный абзац",
    content:"Старый текст-фолбэк", image_url:api+cover, image_path:cover, published:false };
  const article = path => ({version:1,blocks:[
    {type:"text",text:"## Текст"},
    {type:"photos",paths:[path]},
    {type:"table",caption:"Тестовая таблица",headers:["Место","Участник"],rows:[["3","Третье"],["3","Второе третье"]]}
  ]});
  const photo = path => ({image_path:path,image_url:api+path,caption:"Подпись",alt_text:"Описание"});
  const save = (id,stamp,data,doc,media,removed=[]) => db.query(
    "select public.save_news_article($1,$2,$3,$4,$5,$6::bigint[]) as result",
    [id,stamp,JSON.stringify(data),doc===null?null:JSON.stringify(doc),JSON.stringify(media),removed]).then(r=>r.rows[0].result);
  const args=[null,null,payload,article(first),[photo(first)]];
  await assert.rejects(as("anon",null,()=>save(...args)),{code:"42501"});
  await assert.rejects(as("authenticated",nonAdmin,()=>save(...args)),{code:"42501"});
  await assert.rejects(editor(()=>save(null,null,payload,{version:2,blocks:[]},[])),{code:"23514"});
  await assert.rejects(editor(()=>save(null,null,payload,article(first),[])),{code:"23514"});
  await assert.rejects(editor(()=>save(null,null,payload,article(first),[{...photo(first),image_url:"https://other.invalid/"+first}])),{code:"23514"});
  assert.deepEqual(await snapshot(),initial);

  const draft=await editor(()=>save(...args));
  const draftId=draft.id;
  assert.deepEqual(draft.retired_paths,[]);
  const state = () => db.query("select published,updated_at::text stamp,content_blocks from news where id=$1",[draftId]).then(r=>r.rows[0]);
  const visible = () => as("anon",null,()=>db.query(
    "select (select count(*) from news where id=$1)::int as news, (select count(*) from news_photos where news_id=$1)::int as photos",[draftId]
  )).then(r=>r.rows[0]);
  assert.deepEqual(await visible(),{news:0,photos:0});
  assert.deepEqual((await state()).content_blocks,article(first));
  const originalPhoto=(await db.query("select id from news_photos where news_id=$1",[draftId])).rows[0].id;
  const legacyPhoto=(await db.query("select id from news_photos where news_id=$1",[legacy])).rows[0].id;
  const stamp=(await state()).stamp;
  const draftSnapshot=await snapshot();
  await assert.rejects(editor(()=>save(draftId,stamp,{...payload,published:true,title:"Should roll back"},article(first),[photo(second)],[originalPhoto])),{code:"23514"});
  await assert.rejects(editor(()=>save(draftId,stamp,payload,article(first),[{id:legacyPhoto,image_path:"old.jpg"}])),{code:"PT409"});
  assert.deepEqual(await snapshot(),draftSnapshot);
  assert.deepEqual(await visible(),{news:0,photos:0});
  const published=await editor(()=>save(draftId,stamp,{...payload,published:true},article(second),[photo(second)],[originalPhoto]));
  assert.deepEqual(published.retired_paths,[first]);
  assert.deepEqual(await visible(),{news:1,photos:1});
  assert.deepEqual((await state()).content_blocks,article(second));
  await assert.rejects(editor(()=>save(draftId,stamp,payload,null,[])),{code:"PT409"});
  await assert.rejects(editor(()=>save(null,null,payload,article(second),[photo(second)])),{code:"23514"});
  const secondPhoto=(await db.query("select id,image_path from news_photos where news_id=$1",[draftId])).rows[0];
  const stamp2=(await state()).stamp;
  await editor(()=>save(draftId,stamp2,{...payload,published:true},null,[secondPhoto]));
  assert.equal((await state()).content_blocks,null);
  assert.deepEqual(await visible(),{news:1,photos:1});
});

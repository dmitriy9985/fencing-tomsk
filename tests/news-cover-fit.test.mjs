import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("whole fits photos by default; prior manual crop and explicit choices survive", async () => {
  const box = { window: {}, document: { querySelectorAll: () => [] } };
  runInNewContext(await readFile(new URL("../js/cover-position.js", import.meta.url), "utf8"), box);
  const c = box.window.FFTOCover;
  const image = { style: {}, dataset: {} };
  c.applyNews(image, null, null);
  assert.deepEqual(image, { style: { objectPosition: "" }, dataset: { newsCoverFit: "contain" } });
  c.applyNews(image, null, [43, 21]);
  assert.deepEqual(image, { style: { objectPosition: "43% 21%" }, dataset: { newsCoverFit: "cover" } });
  c.applyNews(image, "contain", [43, 21]);
  assert.deepEqual(image, { style: { objectPosition: "" }, dataset: { newsCoverFit: "contain" } });
  c.applyNews(image, "cover", null);
  assert.equal(image.dataset.newsCoverFit, "cover");
  c.applyNews(image, "contain onload=alert(1)", [999, 999]);
  assert.equal(image.dataset.newsCoverFit, "contain");
});

test("supports old news schemas and doesn't mask unrelated errors", async () => {
  const box = { window: {}, document: { querySelectorAll: () => [] } };
  runInNewContext(await readFile(new URL("../js/cover-position.js", import.meta.url), "utf8"), box);
  const seen = [];
  const c = box.window.FFTOCover;
  const res = await c.readNews(async fields => {
    seen.push(fields);
    if (fields.includes("cover_fit")) return { error: { code: "42703", message: "column news.cover_fit does not exist" } };
    if (fields.includes("content_blocks")) return { error: { code: "PGRST204", message: "Missing content_blocks" } };
    return { data: [{ id: 1 }] };
  }, "id", { blocks: true });
  assert.deepEqual(seen, ["id,cover_position,cover_fit,content_blocks", "id,cover_position,content_blocks", "id,cover_position"]);
  assert.deepEqual([...res.newsFields], ["cover_position"]);
  assert.deepEqual(res.data, [{ id: 1 }]);
  const invalid = await c.readNews(async () => ({ error: { code: "42501", message: "permission denied" } }), "id");
  assert.equal(invalid.error.code, "42501");
});

test("additive SQL preserves old callers and RLS; article, photos and mode are atomic", async (t) => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec([
    "create role anon; create role authenticated;",
    "create schema auth; grant usage on schema auth to authenticated;",
    "create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;",
    "create table auth.users(id uuid primary key);",
    "create schema storage;",
    "create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);",
    "create table storage.objects(bucket_id text,name text);"
  ].join("\n"));
  const load = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
  for (const migration of ["setup.sql","site-admin-extension.sql","news-multiple-photos.sql","cover-position.sql","news-blocks.sql"]) {
    await db.exec(await load(migration));
  }
  const editor = "20000000-0000-4000-8000-000000000001";
  const visitor = "20000000-0000-4000-8000-000000000002";
  await db.query("insert into auth.users values($1),($2)",[editor,visitor]);
  await db.query("insert into public.admin_users(user_id) values($1)",[editor]);
  const initialId = (await db.query("insert into public.news(title,date,summary,content,published,cover_position) values('Existing','2026-01-01','Summary','Body',true,ARRAY[38,18]::smallint[]) returning id")).rows[0].id;
  const old = (await db.query("select to_jsonb(n) data from public.news n where id=$1",[initialId])).rows[0].data;
  for (let i=0;i<2;i++) await db.exec(await load("news-cover-fit.sql"));
  const record=async id=>(await db.query("select to_jsonb(n) data from public.news n where id=$1",[id])).rows[0].data;
  assert.deepEqual(await record(initialId),{...old,cover_fit:null});
  const role=async (name,sub,fn)=>{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[sub || ""]);
    await db.exec("set role "+name);
    try { return await fn(); } finally { await db.exec("reset role"); }
  };
  const path = editor + "/approved-cover.webp";
  const payload = {title:"Draft",date:"2026-12-21",summary:"Summary",content:"Body",
    image_url:"https://fixture-project.supabase.co/storage/v1/object/public/news-images/" + path,
    image_path:path,published:false,cover_position:[43,18]};
  const article = {version:1,blocks:[{type:"text",text:"## Text"}]};
  const stamp=async id=>(await db.query("select updated_at::text stamp from public.news where id=$1",[id])).rows[0].stamp;
  const save = (id,ts,data,mode,doc=article)=>{
    const args=[id,ts,JSON.stringify(data),JSON.stringify(doc),"[]",[]];
    if(mode!==undefined)args.push(mode);
    const call = "select public.save_news_article($1,$2,$3,$4,$5,$6::bigint[]"+(mode===undefined?"":",$7::text")+") result";
    return db.query(call,args).then(x=>x.rows[0].result);
  };
  await assert.rejects(role("anon",null,()=>save(null,null,payload,"contain")),{code:"42501"});
  await assert.rejects(role("authenticated",visitor,()=>save(null,null,payload,"cover")),{code:"42501"});
  await assert.rejects(role("authenticated",editor,()=>save(null,null,payload,"bad")),{code:"23514"});
  const created = await role("authenticated",editor,()=>save(null,null,payload,"contain"));
  assert.equal((await record(created.id)).cover_fit,"contain");
  assert.deepEqual((await record(created.id)).cover_position,[43,18]);
  const before=await record(created.id);
  const ts=await stamp(created.id);
  await assert.rejects(role("authenticated",editor,()=>save(created.id,ts,{...payload,title:"Should roll back"},"cover",{version:2,blocks:[]})),{code:"23514"});
  assert.deepEqual(await record(created.id),before);
  await assert.rejects(role("authenticated",editor,()=>save(created.id,"2000-01-01",{...payload,title:"Stale"},"cover")),{code:"PT409"});
  assert.deepEqual(await record(created.id),before);
  await role("authenticated",editor,()=>save(created.id,ts,payload,"cover"));
  assert.equal((await record(created.id)).cover_fit,"cover");
  const updatedTs=await stamp(created.id);
  await role("authenticated",editor,()=>save(created.id,updatedTs,{...payload,title:"Legacy edit"},undefined));
  assert.equal((await record(created.id)).cover_fit,"cover");
  assert.equal((await role("anon",null,()=>db.query("select count(*)::int count from public.news where id=$1",[created.id]))).rows[0].count,0);
});

test("offline correction leaves article JSON and other images untouched, and rolls back if caption changed", async (t) => {
  const { PGlite } = await import(process.env.PGLITE_MODULE || "@electric-sql/pglite");
  const { prepare, proposedSQL } = await import("../tools/prepare-news-cover-correction.mjs");
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec([
    "create table public.news(id bigint primary key,title text,published boolean,content_blocks jsonb,cover_fit text);",
    "create table public.news_photos(id bigint primary key,news_id bigint references public.news,id_from_import integer,",
    "image_path text, caption text,alt_text text);"
  ].join("\n"));
  const doc = {version:1,blocks:[{type:"photos",paths:["fixture/selected.webp","fixture/other.webp"]}]};
  const source = {
    news_id:1,news_title:"Original title",blocks:doc,
    news_photos:[
      {id:3,basename:"selected.webp",image_path:"fixture/selected.webp",caption:"Editorial placeholder",alt_text:"Accessibility description"},
      {id:5,basename:"other.webp",image_path:"fixture/other.webp",caption:"Keep original",alt_text:"Keep alt"}
    ]
  };
  const proposal = prepare(source,{caption:"Editorial placeholder",photoSource:"selected.webp",altText:"Replacement description"});
  assert.equal(proposal.photo.replacementAlt,"Accessibility description");
  assert.deepEqual(proposal.expectedContent,doc);
  assert.equal(source.news_photos[0].caption,"Editorial placeholder");
  const ready = proposedSQL(proposal);
  await db.query("insert into public.news values(1,'Original title',true,$1::jsonb,null),(2,'Elsewhere',true,$1::jsonb,null)",[JSON.stringify(doc)]);
  await db.exec("insert into public.news_photos values(3,1,1,'fixture/selected.webp','Already edited','Accessibility description'),(5,1,2,'fixture/other.webp','Keep original','Keep alt');");
  await assert.rejects(db.exec(ready),{code:"P0001"});
  await db.exec("rollback");
  assert.equal((await db.query("select cover_fit from news where id=1")).rows[0].cover_fit,null);
  await db.exec("update public.news_photos set caption='Editorial placeholder' where id=3;");
  await db.exec(ready);
  assert.deepEqual((await db.query("select content_blocks,cover_fit from news order by id")).rows,[
    {content_blocks:doc,cover_fit:"contain"},{content_blocks:doc,cover_fit:null}
  ]);
  assert.deepEqual((await db.query("select id,caption,alt_text from news_photos order by id")).rows,[
    {id:3,caption:null,alt_text:"Accessibility description"},{id:5,caption:"Keep original",alt_text:"Keep alt"}
  ]);
});

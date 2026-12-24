import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const sql = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
const admin = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

test("staged away region policy, narrow legacy origin backfill, exact visibility and rollback", async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table auth.users (id uuid primary key);
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text);
  `);
  for(const file of ["setup.sql","site-admin-extension.sql","results-structured-data.sql","results-other-participants.sql"])
    await db.exec(await sql(file));
  await db.exec(`
    insert into auth.users values ('${admin}'),('${other}');
    insert into public.admin_users(user_id) values ('${admin}');
    insert into competition_results(id,competition_date,title,published,result_text) values
      (1,'2026-12-01','Legacy',true,'Прежний текст'),
      (2,'2026-12-01','Legacy unpublished',false,''),
      (3,'2026-12-01','Legacy clean',true,'');
    insert into competition_result_entries(id,competition_result_id,place,participant_name) values
      (1,1,1,'A'),(2,1,2,'B'),(3,1,3,'C'),(4,2,1,'D'),(5,3,2,'E');
    select setval('competition_result_entries_id_seq',100);
  `);
  await db.exec(await sql("results-atomic-save.sql"));
  await db.exec(await sql("results-scope-import.sql"));
  await db.exec(`
    insert into competition_results(id,competition_date,title,published,result_scope) values
    (4,'2026-12-01','Away',true,'away'),(5,'2026-12-01','Away unpublished',false,'away'),(6,'2026-12-01','Home',true,'ffto');
    insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city) values
    (10,4,1,'City','г. Томск'),(11,4,2,'Region','ТОМСКАЯ  ОБЛАСТЬ'),
    (12,4,3,'Mixed','Томск / Омск'),(13,4,4,'Foreign','Омск'),(14,4,5,'Unknown','Томский район'),
    (15,4,6,'Invalid region prefix','г. Томская область'),(16,4,7,'Substring','Томская область / Томск'),
    (17,5,1,'Draft','Томская область'),(18,6,1,'Home','Омск');
  `);
  const as=async(role,user,action)=>{
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??""]);
    await db.exec("set role "+role);
    try{return await action()}finally{await db.exec("reset role")}
  };
  const editor=fn=>as("authenticated",admin,fn);
  const visible=(role="anon",user=null)=>as(role,user,async()=>(await db.query("select id from competition_result_entries order by id")).rows.map(r=>r.id));
  const snapshot=async()=>(await db.query("select (select jsonb_agg(to_jsonb(r) order by id) from competition_results r) as r, (select jsonb_agg(to_jsonb(e) order by id) from competition_result_entries e) as e")).rows[0];
  const original=await snapshot(); const oldPublic=[1,2,3,5,10,18];
  assert.deepEqual(await visible(),oldPublic);
  // Transaction rollback covers both policy and trigger replacement.
  await db.exec("begin");await db.exec(await sql("results-away-region.sql"));
  assert.deepEqual(await visible(),[1,2,3,5,10,11,18]);await db.exec("rollback");
  assert.deepEqual(await visible(),oldPublic);assert.deepEqual(await snapshot(),original);
  await db.exec(await sql("results-away-region.sql"));await db.exec(await sql("results-away-region.sql"));
  assert.deepEqual(await snapshot(),original);
  assert.deepEqual(await visible(),[1,2,3,5,10,11,18]);
  assert.deepEqual(await visible("authenticated",other),[1,2,3,5,10,11,18]);
  assert.equal((await visible("authenticated",admin)).length,14);
  const expectBlocked=async (query)=>{
    const before=await snapshot();await assert.rejects(editor(()=>db.exec(query)),{code:"23514"});assert.deepEqual(await snapshot(),before);
  };
  await expectBlocked("update competition_result_entries set participant_city='Томская область',place=9 where id=2");
  await expectBlocked("update competition_result_entries set participant_city='Томская область',participant_name='new' where id=2");
  await expectBlocked("update competition_result_entries set participant_city='Томская область',team_members=array['X'] where id=2");
  await expectBlocked("update competition_result_entries set participant_city='Томская область' where id=4");
  await expectBlocked("insert into competition_result_entries(competition_result_id,place,participant_name,participant_city) values (1,4,'new','Томская область')");
  const beforeOther=await snapshot();
  await as("authenticated",other,()=>db.exec("update competition_result_entries set participant_city='Томская область' where id=2"));
  assert.deepEqual(await snapshot(),beforeOther);
  await editor(()=>db.exec("update competition_result_entries set participant_city=' Томская область ' where id=1; update competition_result_entries set participant_city='Томск / Омск' where id=2; update competition_result_entries set participant_city='Томская область' where id=5"));
  const after=await snapshot();
  assert.deepEqual(after.r,original.r);
  const strip=x=>x.e.map(({participant_city,updated_at,...rest})=>rest);
  assert.deepEqual(strip(after),strip(original));
  assert.deepEqual(await visible(),[1,2,3,5,10,11,18]); // mixed/null legacy still accessible; no new publication
  await expectBlocked("update competition_result_entries set participant_city='Томск' where id=1");
  await expectBlocked("update competition_result_entries set participant_city=null where id=1");
  await expectBlocked("update competition_results set result_scope='away' where id=1"); // free text unchanged
  // Clean verified legacy protocol may now be classified without losing rows.
  await editor(()=>db.exec("update competition_results set result_scope='away' where id=3"));
  assert.deepEqual(await visible(),[1,2,3,5,10,11,18]);
  assert.equal((await db.query("select result_scope from competition_results where id=3")).rows[0].result_scope,"away");
});

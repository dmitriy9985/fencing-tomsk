import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const sql = name => readFile(new URL("../supabase/" + name, import.meta.url), "utf8");
const admin = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

test("Архив остаётся на месте, выездной протокол защищён RLS, импорт атомарен и сохраняет места", async t => {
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
  `);
  for (const file of ["setup.sql","site-admin-extension.sql","results-structured-data.sql","results-other-participants.sql"]) {
    await db.exec(await sql(file));
  }
  await db.exec(`
    insert into auth.users values ('${admin}'), ('${other}');
    insert into public.admin_users(user_id) values ('${admin}');
    insert into public.competition_events(id,title,start_date,published) values (101,'Событие','2026-10-01',true);
    insert into public.competition_results(id,competition_date,title,published) values (101,'2026-10-01','Прежний результат',true);
    insert into public.competition_result_entries(id,competition_result_id,place,participant_name) values (101,101,1,'Прежний участник');
    update public.competition_results set result_text='Исходная сводка' where id=101;
    select setval('public.competition_result_entries_id_seq',101);
    insert into public.competition_results(id,competition_date,title,published,event_id) values
      (102,'2026-10-01','Архивная категория',true,101);
    insert into public.competition_result_entries(competition_result_id,place,participant_name) values (102,7,'Архив без города');
  `);
  const snapshot = () => db.query(`
    select (select jsonb_agg(to_jsonb(r) order by id) from competition_results r) as results,
           (select jsonb_agg(to_jsonb(e) order by id) from competition_result_entries e) as entries
  `).then(x => x.rows[0]);
  const existing = await snapshot();
  await db.exec(await sql("results-atomic-save.sql"));
  assert.deepEqual(await snapshot(), existing);

  async function as(role, user, action) {
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
    await db.exec("set role " + role);
    try { return await action(); } finally { await db.exec("reset role"); }
  }
  await db.exec(await sql("results-scope-import.sql"));
  await db.exec(await sql("results-scope-import.sql"));
  const archived = (await snapshot()).results[0];
  assert.equal(archived.result_scope, null);
  assert.equal(archived.title, existing.results[0].title);
  assert.deepEqual((await as("anon", null, () => db.query("select id,place,participant_city from competition_result_entries where id=101"))).rows,
                   [{id:101,place:1,participant_city:null}]);
  const parent = {competition_date:"2026-12-20",title:"Турнир",city:"Уфа",category:"",result_text:"",published:true,result_scope:"away"};
  const entry=(i,c)=>({place:i===1?3:i===2?3:i+5,participant_name:"Участник " + i,weapon:"Шпага",age_category:"Юниоры",competition_format:i%2?"team":"individual",team_members:[],participant_city:c,sort_order:i});
  const save=(data,entries,id=null,stamp=null)=>db.query("select public.save_competition_result($1,$2,$3,$4,'{}') as id",
     [id,stamp,JSON.stringify(data),JSON.stringify(entries)]).then(r=>r.rows[0].id);
  const editor=action=>as("authenticated",admin,action);
  const list=(id,role="anon",user=null)=>as(role,user,()=>db.query("select place from competition_result_entries where competition_result_id=$1 order by sort_order",[id]).then(x=>x.rows.map(r=>r.place)));
  const rows=Array.from({length:300},(_,i)=>entry(i,i%3===0?"Томск":i===1?"г. ТОМСК":i===2?"Томск":"Томская область"));
  const id=await editor(()=>save(parent,rows));
  const tomskPlaces=rows.filter((_,i)=>i%3===0||i===1||i===2).map(x=>x.place);
  assert.deepEqual(await list(id),tomskPlaces);
  assert.deepEqual(await list(id,"authenticated",other),tomskPlaces);
  assert.equal((await list(id,"authenticated",admin)).length,300);
  const all=await editor(()=>save({...parent,result_scope:"ffto"},rows));
  assert.equal((await list(all)).length,300);
  const before=await snapshot();
  const invalid=async (action,code)=>{await assert.rejects(editor(action),{code}); assert.deepEqual(await snapshot(),before);};
  await invalid(()=>save({...parent,result_scope:null},[]),"23514");
  await invalid(()=>save({...parent,other_participants:"Неклассифицированный список"},[]),"23514");
  await invalid(()=>save(parent,[entry(1,"Томск"),entry(2," ")]),"23514");
  await invalid(()=>save(parent,[entry(1,"Томск"),{...entry(1,"г.Томск"),place:11}]),"23505");
  const legacyStamp=await db.query("select updated_at::text from competition_results where id=101").then(r=>r.rows[0].updated_at);
  await invalid(()=>save({...parent,result_scope:null},[entry(1,"Томск")],101,legacyStamp),"23514");
  await invalid(()=>save({...parent,result_scope:null,result_text:"Новое описание"},[],101,legacyStamp),"23514");
  const stamp=await db.query("select updated_at::text from competition_results where id=$1",[id]).then(r=>r.rows[0].updated_at);
  await invalid(()=>save(parent,[{...entry(1,"Томск"),place:9}],id,stamp),"23505");
  await invalid(()=>save({...parent,result_scope:null},[],id,stamp),"23514");
  await invalid(()=>save(parent,Array(1001).fill(entry(1,"Томск"))),"22023");
  await assert.rejects(as("authenticated",other,()=>save(parent,[])),{code:"42501"});
  const classified=await editor(()=>save({...parent,event_id:101},[entry(1,"Томск")]));
  assert.deepEqual(await list(102),[]); // old city is unknown, not deleted
  assert.deepEqual(await list(102,"authenticated",admin),[7]);
  assert.equal((await db.query("select result_scope from competition_results where id=102")).rows[0].result_scope,"away");
  await assert.rejects(editor(()=>save({...parent,event_id:101,result_scope:"ffto"},[])),{code:"23514"});
  assert.deepEqual(await list(classified),[3]);
  await editor(()=>save(parent,[],101,legacyStamp));
  assert.equal((await editor(()=>db.query("select result_text from competition_result_text_history where competition_result_id=101"))).rows[0].result_text,"Исходная сводка");
  assert.equal((await as("authenticated",other,()=>db.query("select * from competition_result_text_history"))).rows.length,0);
  await assert.rejects(as("anon",null,()=>db.query("select * from competition_result_text_history")),{code:"42501"});
  const hidden=await editor(()=>save({...parent,published:false},[entry(1,"Томск")]));
  assert.deepEqual(await list(hidden),[]);
});

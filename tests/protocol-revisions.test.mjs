import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {randomUUID,webcrypto} from "node:crypto";
import {runInNewContext} from "node:vm";
const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");
const sql=n=>readFile(new URL("../supabase/"+n,import.meta.url),"utf8");
const libbox={crypto:webcrypto,TextDecoder};runInNewContext(await readFile(new URL("../js/protocol-revision.js",import.meta.url),"utf8"),libbox);
const lib=libbox.FFTOProtocolRevision;
const entry=(id,name,place=3,city="Томск",extra={})=>({id,participant_name:name,participant_city:city,place,weapon:"Шпага",age_category:"",competition_format:"individual",team_members:[],...extra});
test("one correction, same file zero, absent retained, homonym manually resolved, two bronzes and PDF fail closed",async()=>{
 const old=[entry(1,"Синтетик А"),entry(2,"Синтетик Б"),entry(3,"Другая строка",8)];
 const patch=[{...old[0],place:2,source_row:2},{...old[1],source_row:3}];
 let d=lib.compare(patch,old);assert.deepEqual([...d.changes.map(x=>x.kind)],["changed","same"]);assert.equal(d.missing.length,1);
 let next=lib.apply(d,old);assert.equal(next.rows.length,3);assert.equal(next.provenance.length,1);assert.equal(next.rows[0].id,1);assert.equal(next.rows[2].place,8);
 d=lib.compare(patch,next.rows);assert(d.changes.every(x=>x.kind==="same"));
 const wrong=[{...old[0],participant_city:"Омск",source_row:2}];assert.equal(lib.compare(wrong,old).issues.length,1);
 d=lib.compare(wrong,old,{2:"1"});assert.equal(d.changes[0].kind,"changed");
 assert.equal(lib.compare([{...old[0],source_row:2},{...old[0],source_row:3}],old).issues.length,2);
 const team=entry(4,"Учебная команда",3,"Томск",{competition_format:"team",team_members:["А","Б"]});
 assert.equal(lib.compare([{...team,team_members:["А","В"],source_row:2}],[team]).issues.length,1);
 assert.throws(()=>lib.pdfText("Участник на отдельной строке"));
 const parsed=lib.pdfText("--- PAGE 2 ---\nМесто\tУчастник\tГород\n3\tСинтетический\tТомск");assert.equal(parsed.loc[0].page,2);
 const file=new File([new Uint8Array([1,2,3])],"fixture.csv");assert.equal((await lib.source(file)).source_sha256.length,64);
});
test("T4 immutable delta, exact receipt, duplicate source, role grants, CAS, no disappearance; rollback preserves T3",async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table auth.users(id uuid primary key);create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;`);
 for(const n of ["setup.sql","site-admin-extension.sql","news-multiple-photos.sql","cover-position.sql","news-blocks.sql","news-cover-fit.sql","results-structured-data.sql","results-other-participants.sql","calendar-flexible-dates.sql","calendar-event-details.sql","calendar-participants.sql","competition-schedule.sql","gallery-event-link.sql","competition-partners.sql"])await db.exec(await sql(n));
 const admin="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002";
 await db.query("insert into auth.users values($1),($2)",[admin,other]);await db.query("insert into admin_users(user_id) values($1)",[admin]);
 await db.exec("insert into competition_events(id,title,start_date,published) values(11,'Synthetic','2026-12-25',true);insert into competition_results(id,competition_date,title,event_id,published) values(31,'2026-12-25','Protocol',11,true)");
 for(const n of ["results-atomic-save.sql","results-scope-import.sql","results-away-region.sql"])await db.exec(await sql(n));
 await db.exec("update competition_results set result_scope='ffto' where id=31;insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city,weapon,age_category,competition_format,team_members,sort_order) values(91,31,3,'Синтетик А','Томск','Шпага','','individual','{}',0),(92,31,3,'Синтетик Б','Омск','Шпага','','individual','{}',1),(93,31,8,'Отсутствующая запись','Томск','Шпага','','individual','{}',2);select setval('competition_result_entries_id_seq',100)");
 for(const n of ["results-organizer-preview.sql","admin-safety.sql","tournament-workspace.sql"])await db.exec(await sql(n));
 const query=async(q,args=[])=> (await db.query(q,args)).rows;
 const migration=await sql("protocol-versions.sql");
 const before=await query("select * from competition_result_entries order by id");
 const wrapper=await query("select pg_get_functiondef('public.save_admin_operation(uuid,timestamptz,text,jsonb)'::regprocedure) as source");
 await db.exec(migration.replace(/commit;\s*$/,"rollback;"));assert.deepEqual(await query("select * from competition_result_entries order by id"),before);assert.deepEqual(await query("select pg_get_functiondef('public.save_admin_operation(uuid,timestamptz,text,jsonb)'::regprocedure) as source"),wrapper);
 await db.exec(migration);assert.deepEqual(await query("select * from competition_result_entries order by id"),before);
 async function act(user,fn){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||""]);await db.exec("set role "+(user?"authenticated":"anon"));try{return await fn()}finally{await db.exec("reset role")}}
 const req=async(hash="a".repeat(64))=>({p_id:31,p_expected_updated_at:(await query("select updated_at::text rev from competition_results where id=31"))[0].rev,
 p_result:{result_scope:"ffto",competition_date:"2026-12-25",title:"Protocol",city:"",category:"",event_id:11,news_id:null,result_text:"",other_participants:null,published:true,protocol_url:null,date_label:null},
 p_entries:before.map((r,i)=>({id:r.id,place:i===0?2:r.place,participant_city:r.participant_city,participant_name:r.participant_name,weapon:r.weapon,age_category:r.age_category,competition_format:r.competition_format,team_members:r.team_members,sort_order:i})),p_removed_ids:[],p_scope_confirmation:null,source_sha256:hash,source_format:"csv",provenance:[{row:2,page:null,decision:"changed",entry_id:91,manual:false}]});
 const p=await req(),id=randomUUID(),stamp=new Date().toISOString();
 const save=(payload,uuid=id,op="protocol_revision")=>query("select public.save_admin_operation($1,$2,$3,$4::jsonb) data",[uuid,stamp,op,JSON.stringify(payload)]).then(x=>x[0].data);
 await assert.rejects(act(other,()=>save(p)),{code:"42501"});await assert.rejects(act(null,()=>save(p)),{code:"42501"});
 await assert.rejects(act(admin,()=>save({...p,p_entries:p.p_entries.slice(0,2)})),{code:"22023"});
 const first=await act(admin,()=>save(p));assert.equal(first.version_no,1);assert.deepEqual(await act(admin,()=>save(p)),first);
 const duplicate=await act(admin,()=>save(p,randomUUID()));assert.equal(duplicate.duplicate_source,true);
 const versions=await query("select * from competition_result_protocol_versions");assert.equal(versions.length,1);assert.equal(versions[0].before_rows.length,1);assert.equal(versions[0].after_rows.length,1);assert.equal(versions[0].after_rows[0].place,2);
 assert.deepEqual((await query("select id,place from competition_result_entries order by id")).map(r=>[r.id,r.place]),[[91,2],[92,3],[93,8]]);
 await assert.rejects(act(admin,()=>save({...p,source_sha256:"b".repeat(64)},randomUUID())),{code:"PT409"});
 const dup=await req("c".repeat(64));dup.p_entries=[...p.p_entries,{...p.p_entries[0],id:null,sort_order:3}];dup.provenance=[{row:8,page:null,decision:"new",entry_id:null,manual:true}];
 await assert.rejects(act(admin,()=>save(dup,randomUUID())),{code:"23505"});
 assert.equal((await query("select count(*)::int n from competition_result_entries where competition_result_id=31"))[0].n,3);

 assert.equal((await act(other,()=>query("select count(*)::int n from competition_result_protocol_versions")))[0].n,0);
 await assert.rejects(act(admin,()=>query("delete from competition_result_protocol_versions")),{code:"42501"});
 await assert.rejects(act(null,()=>query("select * from competition_result_protocol_versions")),{code:"42501"});
 await db.exec("update competition_results set published=false where id=31");await assert.rejects(query("delete from competition_results where id=31"),e=>["23503","23001"].includes(e.code));
 assert.equal((await query("select count(*)::int n from competition_result_protocol_versions"))[0].n,1);
 // Correction wrapper must not bypass A1's event classification guard or away RLS.
 const conflict=await req("d".repeat(64));conflict.p_result.result_scope="away";conflict.p_result.published=false;
 await assert.rejects(act(admin,()=>save(conflict,randomUUID())),{code:"23514"});
 await db.exec("insert into competition_results(id,competition_date,title,published,result_scope) values(32,'2026-12-25','Synthetic away',true,'away');insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city,weapon,age_category,competition_format,team_members,sort_order) values(94,32,3,'Synthetic local','Томская область','Шпага','','individual','{}',0),(95,32,8,'Synthetic foreign','Омск','Шпага','','individual','{}',1)");
 const visible=()=>query("select id from competition_result_entries where competition_result_id=32 order by id");assert.deepEqual(await act(null,visible),[{id:94}]);
 const priorAway=await query("select * from competition_result_entries where competition_result_id=32 order by id");
 const a={p_id:32,p_expected_updated_at:(await query("select updated_at::text rev from competition_results where id=32"))[0].rev,p_result:{...p.p_result,event_id:null,title:"Synthetic away",result_scope:"away",published:true},p_entries:priorAway.map((r,i)=>({id:r.id,place:r.place,participant_name:r.participant_name,participant_city:i===0?"Омск":r.participant_city,weapon:r.weapon,age_category:r.age_category,competition_format:r.competition_format,team_members:r.team_members,sort_order:i})),p_removed_ids:[],p_scope_confirmation:null,source_sha256:"e".repeat(64),source_format:"csv",provenance:[{row:2,page:null,decision:"changed",entry_id:94,manual:true}]};
 const aid=randomUUID(),savedAway=await act(admin,()=>save(a,aid));assert.equal(savedAway.version_no,1);assert.deepEqual(await act(admin,()=>save(a,aid)),savedAway);
 assert.deepEqual(await act(null,visible),[]);assert.deepEqual(await act(other,visible),[]);assert.deepEqual(await act(admin,visible),[{id:94},{id:95}]);
 assert.equal((await query("select count(*)::int n from competition_result_protocol_versions where result_id=32"))[0].n,1);

});

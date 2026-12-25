import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");
const sql=name=>readFile(new URL("../supabase/"+name,import.meta.url),"utf8");
test("T3 route, unique materials, search and program copy are deterministic and do not expose people",async()=>{
 const box={window:{},document:{getElementById:()=>null}};runInNewContext(await readFile(new URL("../admin/workspace.js",import.meta.url),"utf8"),box);
 const api=box.window.FFTOAdminRoute,plain=x=>JSON.parse(JSON.stringify(x));
 assert.equal(api.parse("#results").section,"results");
 assert.deepEqual(plain(api.parse("#results/new?event=12")),{section:"results",id:"new",event:12,hash:"#results/new?event=12"});
 assert.equal(api.parse("#tournament/12").id,12);
 for(const route of ["#news/NaN","#tournament/new","#desk/12","#results/new?event=99999999999999999999","#https://evil.invalid","#results/1?event=2&token=x"])assert.equal(api.parse(route).section,"desk");
 const data={events:[{id:12,title:"Турнир",location:"Томск",start_date:"2026-12-25",published:true},{id:13,title:"Другой",location:"Омск"}],
 results:[{id:1,event_id:12,news_id:2,title:"Протокол",published:true,entries:[{participant_name:"Не индексировать имя"}]},{id:3,event_id:12,news_id:2,title:"Второй",published:false},{id:4,event_id:13,news_id:2,title:"Чужой"}],
 news:[{id:2,title:"Новость",date:"2026-12-25",published:false},{id:5,title:"Без протокола",published:true}],
 albums:[{id:6,event_id:12,title:"Альбом",published:true}],partners:[{id:7,name:"Партнёр"}],
 eventNews:[{event_id:12,news_id:2},{event_id:12,news_id:5}],eventPartners:[{event_id:12,partner_id:7},{event_id:13,partner_id:7}]};
 const linked=api.related(data,12);
 assert.deepEqual(plain(linked.results.map(x=>x.id)),[1,3]);assert.deepEqual(plain(linked.news.map(x=>x.id)),[2,5]);
 assert.deepEqual(plain(linked.news[0].sources.map(x=>x.kind)),["direct","result","result"]);
 assert.equal(api.searchMatches(api.searchIndex(data),"новость томск").length,2);
 assert.equal(api.searchMatches(api.searchIndex(data),"новость черновик 25.12.2026").length,1);
 assert.equal(api.searchMatches(api.searchIndex(data),"Не индексировать имя").length,0);
 assert.equal(api.exactDay({start_date:"2026-12-25",end_date:"2026-12-26"}),"");
 assert.equal(api.exactDay({start_date:"2026-12-25",date_precision:"approximate"}),"");
 const original={participant_groups:[{label:"Юниоры",birth_years:"2007–2013"}],schedule:[{date:"2025-12-25",category:"Юниоры",start_time:"10:00",note:"Уточнение"}],time_zone:"Asia/Tomsk",status_override:"cancelled",regulation_url:"https://old.invalid"};
 const copied=plain(api.copyProgram(original));assert.deepEqual(copied.schedule[0],{date:"",category:"Юниоры",start_time:"10:00",note:"Уточнение"});assert.equal(copied.time_zone,"Asia/Tomsk");assert(!("status_override" in copied));assert(!("regulation_url" in copied));assert.equal(original.schedule[0].date,"2025-12-25");
});
test("T3 additive rollback, atomic direct news and one-link partner/album CAS, RLS and group-only zone",async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table auth.users(id uuid primary key);create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;`);
 for(const name of ["setup.sql","site-admin-extension.sql","news-multiple-photos.sql","cover-position.sql","news-blocks.sql","news-cover-fit.sql","results-structured-data.sql","results-other-participants.sql","calendar-flexible-dates.sql","calendar-event-details.sql","calendar-participants.sql","competition-schedule.sql","gallery-event-link.sql","competition-partners.sql"])await db.exec(await sql(name));
 const user="10000000-0000-4000-8000-000000000001",other="10000000-0000-4000-8000-000000000002";
 await db.query("insert into auth.users values($1),($2)",[user,other]);await db.query("insert into admin_users(user_id) values($1)",[user]);
 await db.exec("delete from news;insert into competition_events(id,title,start_date,published,schedule) values(11,'Event A','2026-12-25',true,'[{\"date\":\"2026-12-25\",\"category\":\"Group\",\"start_time\":\"10:00\"}]'),(12,'Event B','2026-12-26',true,'[]'),(13,'Event C','2026-12-27',false,'[]');insert into news(id,title,date,summary,content,published) values(21,'Derived only','2026-12-25','s','c',true),(22,'Independent','2026-12-25','s','c',false);insert into competition_results(id,competition_date,title,event_id,news_id,published) values(31,'2026-12-25','Legacy protocol',11,21,true);insert into gallery_albums(id,title,event_id,published) values(41,'Linked album',11,true),(42,'Standalone',null,false)");
 for(const name of ["results-atomic-save.sql","results-scope-import.sql","results-away-region.sql"])await db.exec(await sql(name));
 await db.exec("update competition_results set result_scope='ffto' where id=31;select setval('competition_results_id_seq',100);select setval('news_id_seq',100);");
 await db.exec(await sql("results-organizer-preview.sql"));await db.exec(await sql("admin-safety.sql"));
 const snapshot=async()=> (await db.query("select (select jsonb_agg(to_jsonb(x) order by id) from competition_events x) events,(select jsonb_agg(to_jsonb(x) order by id) from competition_results x) results,(select jsonb_agg(to_jsonb(x) order by id) from news x) news,(select jsonb_agg(to_jsonb(x) order by id) from gallery_albums x) albums")).rows[0];
 const before=await snapshot(),migration=await sql("tournament-workspace.sql"),a2=(await db.query("select pg_get_functiondef('public.save_admin_operation(uuid,timestamptz,text,jsonb)'::regprocedure) as source")).rows[0].source;
 await db.exec(migration.replace(/commit;\s*$/,"rollback;"));assert.deepEqual(await snapshot(),before);
 assert.equal((await db.query("select to_regclass('public.competition_event_news') is null as absent")).rows[0].absent,true);
 assert.equal((await db.query("select pg_get_functiondef('public.save_admin_operation(uuid,timestamptz,text,jsonb)'::regprocedure) as source")).rows[0].source,a2);
 await db.exec(migration);assert.deepEqual(await snapshot(),before);
 async function as(role,id,fn){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||""]);await db.exec("set role "+role);try{return await fn();}finally{await db.exec("reset role")}}
 const editor=fn=>as("authenticated",user,fn);
 const request=(op,p,id=randomUUID(),start=new Date().toISOString())=>({op,p,id,start});
 const save=r=>db.query("select public.save_admin_operation($1,$2,$3,$4::jsonb) data",[r.id,r.start,r.op,JSON.stringify(r.p)]).then(x=>x.rows[0].data);
 const revision=async(table,id)=>(await db.query("select updated_at::text as rev from "+table+" where id=$1",[id])).rows[0].rev;
 const linkRequest=async(event,kind,id,attach)=>request("event_link",{event_id:event,event_expected:await revision("competition_events",event),kind,material_id:id,material_expected:await revision({news:"news",partner:"competition_partners",album:"gallery_albums"}[kind],id),attach});
 const newsL=await linkRequest(11,"news",22,true);
 await assert.rejects(as("anon",null,()=>save(newsL)),{code:"42501"});await assert.rejects(as("authenticated",other,()=>save(newsL)),{code:"42501"});
 const first=await editor(()=>save(newsL));assert.deepEqual(await editor(()=>save(newsL)),first);
 await assert.rejects(editor(()=>save({...newsL,p:{...newsL.p,attach:false}})),{code:"PT409"});
 assert.equal((await db.query("select count(*)::int n from competition_event_news")).rows[0].n,1);
 await editor(async()=>save(await linkRequest(11,"news",21,true)));assert.equal((await db.query("select count(*)::int n from competition_event_news")).rows[0].n,2);
 await editor(async()=>save(await linkRequest(11,"news",21,false)));assert.equal((await db.query("select news_id from competition_results where id=31")).rows[0].news_id,21);
 await editor(async()=>save(await linkRequest(12,"news",22,true)));assert.equal((await db.query("select count(*)::int n from competition_event_news where news_id=22")).rows[0].n,2);
 await assert.rejects(as("anon",null,()=>db.query("select * from competition_event_news")),{code:"42501"});
 assert.equal((await as("authenticated",other,()=>db.query("select count(*)::int n from competition_event_news"))).rows[0].n,0);
 const partner=await editor(()=>save(request("partner",{id:null,expected:null,fields:{partner_name:"Fixture partner",partner_logo_path:user+"/logos/test.png",partner_website_url:null,partner_sort_order:0,target_event_ids:[11,12]}})));
 const stalePartner=await linkRequest(13,"partner",partner.id,true);
 await editor(async()=>save(await linkRequest(11,"partner",partner.id,false)));
 await assert.rejects(editor(()=>save(stalePartner)),{code:"PT409"});
 await editor(async()=>save(await linkRequest(13,"partner",partner.id,true)));
 assert.deepEqual((await db.query("select event_id from competition_event_partners where partner_id=$1 order by event_id",[partner.id])).rows.map(x=>x.event_id),[12,13]);
 await editor(async()=>save(await linkRequest(11,"album",42,true)));
 await assert.rejects(editor(async()=>save(await linkRequest(12,"album",42,true))),{code:"PT409"});
 await editor(async()=>save(await linkRequest(11,"album",42,false)));assert.equal((await db.query("select event_id from gallery_albums where id=42")).rows[0].event_id,null);
 const contextVersion=await revision("competition_events",11),path=user+"/new.png";
 const articlePayload={p_id:null,p_expected_updated_at:null,p_news:{title:"New event article",date:"2026-12-28",summary:"Synthetic",content:"Synthetic body",image_path:path,image_url:"https://fixture-project.supabase.co/storage/v1/object/public/news-images/"+path,published:false},p_blocks:null,p_photos:[],p_removed_ids:[],p_cover_fit:"contain",p_event_id:11,p_event_expected:contextVersion};
 const articleReq=request("news",articlePayload);
 const article=await editor(()=>save(articleReq));assert.deepEqual(await editor(()=>save(articleReq)),article);
 assert.equal((await db.query("select count(*)::int n from competition_event_news where event_id=11 and news_id=$1",[article.id])).rows[0].n,1);
 assert.equal((await db.query("select published from news where id=$1",[article.id])).rows[0].published,false);
 await assert.rejects(editor(()=>save(request("news",{...articlePayload,p_news:{...articlePayload.p_news,title:"Stale context"}}))),{code:"PT409"});
 assert.equal((await db.query("select count(*)::int n from news where title='Stale context'")).rows[0].n,0);
 assert.equal((await db.query("select time_zone from competition_events where id=11")).rows[0].time_zone,null); // legacy group time unchanged
 const newZone=await editor(()=>save(request("revision",{table:"competition_events",id:null,expected:null,fields:{title:"Group only",start_date:"2026-12-28",time_zone:"Asia/Tomsk",schedule:[{date:"2026-12-28",category:"Group",start_time:"10:30"}]},delete:false})));
 assert.equal((await db.query("select time_zone from competition_events where id=$1",[newZone.id])).rows[0].time_zone,"Asia/Tomsk");
 await assert.rejects(editor(()=>save(request("revision",{table:"competition_events",id:null,expected:null,fields:{title:"Missing zone",start_date:"2026-12-28",schedule:[{date:"2026-12-28",category:"Group",start_time:"10:30"}]},delete:false}))),{code:"23514"});
 assert.deepEqual((await db.query("select id,title,event_id,news_id,published from competition_results where id=31")).rows,[{id:31,title:"Legacy protocol",event_id:11,news_id:21,published:true}]);
});

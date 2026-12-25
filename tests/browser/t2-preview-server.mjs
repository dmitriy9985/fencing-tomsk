// T2 local-only preview: exact T1+T2 migration, synthetic PGlite and in-memory media.
import http from "node:http";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import path from "node:path";
const root=fileURLToPath(new URL("../../",import.meta.url));
const {PGlite}=await import(process.env.PGLITE_MODULE||"@electric-sql/pglite");
const db=new PGlite(),admin="00000000-0000-4000-8000-000000000001";
const sql=name=>readFile(path.join(root,"supabase",name),"utf8");
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table auth.users(id uuid primary key);create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;`);
for(const name of ["setup.sql","site-admin-extension.sql","news-multiple-photos.sql","cover-position.sql","news-blocks.sql","news-cover-fit.sql","results-structured-data.sql","results-other-participants.sql","calendar-flexible-dates.sql","calendar-public-status.sql","calendar-event-details.sql","calendar-participants.sql","competition-schedule.sql","gallery-event-link.sql","competition-partners.sql"])await db.exec(await sql(name));
await db.exec(`-- Remove setup.sql historical demo seeds from this disposable fixture before adding synthetic data.
 delete from news;
 insert into auth.users values('${admin}');insert into admin_users(user_id) values('${admin}');
insert into competition_events(id,title,start_date,published,location) values
 (101,'Тестовый турнир — тип ещё не установлен','2026-12-20',true,'Томск'),
 (102,'Тестовый турнир — подтверждённый выезд','2026-12-21',true,'Томск'),
 (103,'Тестовый турнир — подтверждённый ФФТО','2026-12-22',true,'Омск');
insert into competition_results(id,competition_date,title,published,event_id,result_text) values
 (101,'2026-12-20','Архивный тестовый протокол',true,101,''),(102,'2026-12-20','Старый второй тестовый протокол',true,101,'');
insert into competition_result_entries(id,competition_result_id,place,participant_name) values
 (101,101,1,'Тестовый участник А'),(102,101,8,'Тестовый участник Б'),(103,101,9,'Тестовый участник В'),(104,102,2,'Тестовая команда Г');
select setval('competition_results_id_seq',1000);select setval('competition_result_entries_id_seq',1000);
insert into gallery_albums(id,title,published,description) values(201,'Учебный альбом А',true,'Только синтетический альбом'),(202,'Учебный альбом Б',false,'Только локальная фикстура');
select setval('gallery_albums_id_seq',500);
insert into gallery_photos(album_id,image_url,caption) values(201,'/fixture-image.png','Синтетическое изображение');
update home_content set hero_kicker='Тестовый надзаголовок',hero_title='Фехтование — учебная главная',hero_subtitle='Это только локальный стенд',about_title='Федерация',about_text='Вымышленный текст',hero_image_url='/fixture-image.png',hero_image_alt='Синтетика',about_eyebrow='Учебная страница';
insert into news(title,date,summary,content,image_url,published) values('Учебная новость','2026-12-25','Синтетический анонс','Учебная заметка без реальных данных.','/fixture-image.png',false);`);
for(const name of ["results-atomic-save.sql","results-scope-import.sql","results-away-region.sql"])await db.exec(await sql(name));
await db.exec(`update competition_result_entries set participant_city='Томская область' where id=101;
 update competition_result_entries set participant_city='Омск' where id=102;
 update competition_result_entries set participant_city='Томск' where id=103;
 update competition_result_entries set participant_city='Томск / Омск' where id=104;
 insert into competition_results(id,competition_date,title,published,event_id,result_text,result_scope) values
 (103,'2026-12-21','Тестовый выезд',true,102,'','away'),(104,'2026-12-22','Тестовый ФФТО',true,103,'','ffto');
 insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city) values
 (105,103,3,'Тестовая спортсменка Д','Томск'),(106,103,9,'Тестовый спортсмен Е','Томская область'),(107,104,3,'Тестовая спортсменка Ж','Омск');
 update competition_result_entries set competition_format='team',team_members=array['Первый тестовый участник','Второй тестовый участник'] where id=105;`);
await db.exec(await sql("results-organizer-preview.sql"));
await db.exec(await sql("admin-safety.sql"));
// Ordered migration rehearsal A1 -> A2 -> A8 against the same disposable DB.
for(const name of ["training-schedule.sql"])await db.exec(await sql(name));
await db.exec(await readFile(new URL("../fixtures/training-max.sql",import.meta.url),"utf8"));
for(const name of ["training-day-actions.sql","training-notification-format.sql"])await db.exec(await sql(name));
const trainingSnapshot=async()=>(await db.query(`select (select jsonb_agg(to_jsonb(x) order by id) from training_slots x) slots,(select jsonb_agg(to_jsonb(x) order by slot_id,original_date) from training_exceptions x) exceptions,(select jsonb_agg(to_jsonb(x) order by id) from ffto_training_private.training_day_batches x)batches,(select jsonb_agg(to_jsonb(x) order by id) from ffto_training_private.max_notifications x)queue,(select jsonb_agg(to_jsonb(x) order by id) from competition_result_entries x) entries,(select jsonb_agg(to_jsonb(x) order by id) from competition_results x) results,(select jsonb_agg(to_jsonb(x) order by id) from competition_events x) events,(select jsonb_agg(to_jsonb(x) order by id) from news x) news,(select jsonb_agg(to_jsonb(x) order by id) from gallery_albums x) albums,(select jsonb_agg(to_jsonb(x) order by id) from gallery_photos x) photos,(select jsonb_agg(jsonb_build_object('name',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid),'acl',p.proacl) order by p.oid) from pg_proc p where p.proname in ('save_competition_result','save_admin_operation','admin_operation_receipt','preview_competition_result_scope')) guards`)).rows[0];
const priorTraining=async()=>JSON.stringify((await db.query(`select pg_get_functiondef(oid) definition,proacl from pg_proc where oid='ffto_training_private.training_day_change(date,text,text,jsonb,uuid)'::regprocedure`)).rows[0]);
const beforeA8=JSON.stringify(await trainingSnapshot()),priorTrainingRPC=await priorTraining(),a8=await sql("training-multi-day-preview.sql");
await db.exec(a8.replace(/commit;\s*$/, "rollback;"));if(JSON.stringify(await trainingSnapshot())!==beforeA8)throw Error("A8 rollback changed fixture data");
await db.exec(a8);if(JSON.stringify(await trainingSnapshot())!==beforeA8)throw Error("A8 migration changed fixture data");
await db.exec(await sql("training-notification-format.sql"));await db.exec("drop function public.training_day_request_status(uuid[])");
if(JSON.stringify(await trainingSnapshot())!==beforeA8||await priorTraining()!==priorTrainingRPC)throw Error("A8 pre-write inverse changed data, prior RPC or ACL");
await db.exec(a8);if(JSON.stringify(await trainingSnapshot())!==beforeA8)throw Error("A8 re-application changed fixture data");
// Ordered regression of A9 after A1, A2 and A8. No data changes are permitted.
const allSnapshot=async()=>JSON.stringify({training:await trainingSnapshot(),other:(await db.query(`select (select to_jsonb(x) from home_content x where id=1) home,(select jsonb_agg(to_jsonb(x) order by id) from competition_partners x) partners,(select jsonb_agg(to_jsonb(x) order by event_id,partner_id) from competition_event_partners x) links,(select jsonb_agg(to_jsonb(x) order by bucket_id,name) from storage.objects x) objects,(select jsonb_agg(to_jsonb(x) order by actor,request_id) from ffto_admin_internal.admin_operation_receipts x) receipts,(select jsonb_agg(to_jsonb(x) order by bucket,path) from ffto_admin_internal.admin_retired_assets x) retired,(select jsonb_agg(to_jsonb(x) order by id) from ffto_training_private.wake_count x) wakes`)).rows[0]});
const routerBefore=(await db.query(`select pg_get_functiondef(oid) definition,proacl from pg_proc where oid='public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)'::regprocedure`)).rows[0];
const homeACL=async()=>JSON.stringify((await db.query(`select relacl from pg_class where oid='public.home_content'::regclass`)).rows[0]);
const beforeA9=await allSnapshot(),aclBefore=await homeACL(),a9=await sql("admin-home-review.sql"),a8Guard=await priorTraining();
await db.exec(a9.replace(/commit;\s*$/, "rollback;"));if(await allSnapshot()!==beforeA9||await homeACL()!==aclBefore)throw Error("A9 rollback changed data or ACL");
await db.exec(a9);if(await allSnapshot()!==beforeA9||await priorTraining()!==a8Guard)throw Error("A9 migration changed fixture data or A8 guard");
await db.exec(routerBefore.definition);await db.exec("grant insert,update on public.home_content to authenticated; drop function public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean)");
const restoredRouter=(await db.query(`select pg_get_functiondef(oid) definition,proacl from pg_proc where oid='public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)'::regprocedure`)).rows[0];
if(await allSnapshot()!==beforeA9||JSON.stringify(restoredRouter)!==JSON.stringify(routerBefore)||await homeACL()!==aclBefore||await priorTraining()!==a8Guard)throw Error("A9 inverse mismatch");
await db.exec(a9);if(await allSnapshot()!==beforeA9||await priorTraining()!==a8Guard)throw Error("A9 re-application mismatched baseline");
// Sequential T3 after A9. The only prior guard intentionally replaced is the
// A2 receipt wrapper; home routing/ACL and all other prior guards remain exact.
const proc=async(name)=>JSON.stringify((await db.query("select pg_get_functiondef(oid) definition,proacl from pg_proc where oid=$1::regprocedure",[name])).rows[0]);
const beforeWrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)"),beforeHomeRouter=await proc("public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)"),beforeHomeHelper=await proc("public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean)"),beforeHomeACL=await homeACL();
const zoneDefinition=async()=>(await db.query(`select pg_get_constraintdef(oid) definition from pg_constraint where conrelid='public.competition_events'::regclass and conname='competition_events_times_zone'`)).rows[0]?.definition;
const oldZone=await zoneDefinition();
const t3Stable=async()=>{const snapshot=JSON.parse(await allSnapshot());snapshot.training.guards=snapshot.training.guards.filter(x=>!x.name.includes("save_admin_operation("));return JSON.stringify(snapshot);};
const beforeT3=await t3Stable(),t3=await sql("tournament-workspace.sql");
const sameT3Prior=async()=>await t3Stable()===beforeT3&&await proc("public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)")===beforeHomeRouter&&await proc("public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean)")===beforeHomeHelper&&await homeACL()===beforeHomeACL&&await priorTraining()===a8Guard;
await db.exec(t3.replace(/commit;\s*$/, "rollback;"));if(!await sameT3Prior()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==beforeWrapper||await zoneDefinition()!==oldZone||(await db.query("select to_regclass('public.competition_event_news') is null v")).rows[0].v!==true)throw Error("T3 rollback mismatch");
await db.exec(t3);if(!await sameT3Prior()||(await db.query("select count(*)::int n from competition_event_news")).rows[0].n!==0)throw Error("T3 migration rewrote data or older guards");
const newWrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)");if(!newWrapper.includes("event_link")||!newWrapper.includes("public.admin_revision_write"))throw Error("T3 receipt wrapper missing expected delegation");
// Pre-write inverse on this empty synthetic junction only; never used for real data.
await db.exec(JSON.parse(beforeWrapper).definition);
await db.exec(`drop trigger t3_news_link_revision on public.competition_event_news; drop trigger t3_partner_link_revision on public.competition_event_partners; drop trigger t3_album_link_revision on public.gallery_albums;
 drop trigger t3_schedule_zone_guard on public.competition_events; drop function public.t3_link_revision(); drop function public.t3_schedule_zone_guard();
 drop function public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean); drop table public.competition_event_news;
 alter table public.competition_events drop constraint competition_events_times_zone; ${oldZone?"alter table public.competition_events add constraint competition_events_times_zone "+oldZone+";":""}`);
if(!await sameT3Prior()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==beforeWrapper||await zoneDefinition()!==oldZone||(await db.query("select to_regclass('public.competition_event_news') is null v, to_regprocedure('public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean)') is null f")).rows[0].v!==true||(await db.query("select to_regprocedure('public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean)') is null f")).rows[0].f!==true)throw Error("T3 pre-write inverse mismatch");
await db.exec(t3);if(!await sameT3Prior()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==newWrapper)throw Error("T3 reapplication mismatch");
const acl=(await db.query(`select relrowsecurity,has_table_privilege('anon','public.competition_event_news','SELECT') anon_read,has_table_privilege('authenticated','public.competition_event_news','SELECT') auth_read,has_table_privilege('authenticated','public.home_content','UPDATE') home_write from pg_class where oid='public.competition_event_news'::regclass`)).rows[0];
if(!acl.relrowsecurity||acl.anon_read||!acl.auth_read||acl.home_write)throw Error("T3/A9 grants or RLS mismatch");
await db.exec("set role anon");try{await db.query("select * from public.competition_event_news");throw Error("T3 anon allowed");}catch(e){if(e.code!=="42501")throw e;}finally{await db.exec("reset role");}
await db.query("select set_config('request.jwt.claim.sub',$1,false)",["00000000-0000-4000-8000-000000000099"]);await db.exec("set role authenticated");
try{if((await db.query("select count(*)::int n from public.competition_event_news")).rows[0].n!==0)throw Error("T3 non-admin RLS failed");}finally{await db.exec("reset role");}
// Synthetic workspace materials, only after all migration identity checks.
await db.exec(`update competition_events set schedule='[{"date":"2026-12-22","category":"Учебная группа","start_time":"10:30"}]',time_zone='Asia/Tomsk' where id=103;
 insert into competition_partners(name,logo_path) values('Учебный партнёр','${admin}/logos/demo.png');
 insert into competition_event_partners(event_id,partner_id) values(102,1),(103,1);
 insert into competition_event_news(event_id,news_id) select 103,id from news where title='Учебная новость'`);
await db.query("select set_config('request.jwt.claim.sub',$1,false)",["00000000-0000-4000-8000-000000000099"]);await db.exec("set role authenticated");
try{if((await db.query("select count(*)::int n from public.competition_event_news")).rows[0].n!==0)throw Error("T3 junction leaked seeded links");}finally{await db.exec("reset role");}

// T4 last: preserve all previously verified A1/A2/A8/A9/T3 rows/links and guards.
const t4Snapshot=async()=>JSON.stringify({stable:await t3Stable(),directNews:(await db.query("select jsonb_agg(to_jsonb(x) order by event_id,news_id) v from public.competition_event_news x")).rows[0].v});
const t4Before=await t4Snapshot(),wrapperT3=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)"),t3LinkGuard=await proc("public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean)"),t3Zone=await zoneDefinition(),t4=await sql("protocol-versions.sql");
const sameT4Prior=async()=>await t4Snapshot()===t4Before&&await proc("public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)")===beforeHomeRouter&&await proc("public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean)")===beforeHomeHelper&&await homeACL()===beforeHomeACL&&await priorTraining()===a8Guard&&await proc("public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean)")===t3LinkGuard&&await zoneDefinition()===t3Zone;
const t4Absent=async()=>{const row=(await db.query("select to_regclass('public.competition_result_protocol_versions') is null v,to_regprocedure('ffto_admin_internal.confirm_protocol_revision(jsonb)') is null f")).rows[0];return row.v&&row.f;};
await db.exec(t4.replace(/commit;\s*$/, "rollback;"));if(!await sameT4Prior()||!await t4Absent()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==wrapperT3)throw Error("T4 rollback mismatch");
await db.exec(t4);if(!await sameT4Prior()||(await db.query("select count(*)::int n from public.competition_result_protocol_versions")).rows[0].n!==0)throw Error("T4 migration rewrote data or earlier guards");
const wrapperT4=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)");if(!wrapperT4.includes("protocol_revision")||!wrapperT4.includes("event_link")||!wrapperT4.includes("public.admin_revision_write")||!wrapperT4.includes("public.save_competition_result"))throw Error("T4 lost prior guarded dispatch");
// Exact inverse before any version exists, not applicable to real history.
await db.exec(JSON.parse(wrapperT3).definition);await db.exec("drop function ffto_admin_internal.confirm_protocol_revision(jsonb); drop table public.competition_result_protocol_versions");
if(!await sameT4Prior()||!await t4Absent()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==wrapperT3)throw Error("T4 pre-write inverse mismatch");
await db.exec(t4);if(!await sameT4Prior()||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==wrapperT4)throw Error("T4 reapplication mismatch");
const t4ACL=(await db.query(`select relrowsecurity,has_table_privilege('anon','public.competition_result_protocol_versions','SELECT') anon_read,has_table_privilege('authenticated','public.competition_result_protocol_versions','SELECT') auth_read,has_table_privilege('authenticated','public.competition_result_protocol_versions','INSERT') auth_insert,has_table_privilege('authenticated','public.competition_result_protocol_versions','UPDATE') auth_update,has_table_privilege('authenticated','public.competition_result_protocol_versions','DELETE') auth_delete from pg_class where oid='public.competition_result_protocol_versions'::regclass`)).rows[0];
if(!t4ACL.relrowsecurity||t4ACL.anon_read||!t4ACL.auth_read||t4ACL.auth_insert||t4ACL.auth_update||t4ACL.auth_delete||(await db.query("select count(*)::int n from pg_constraint where conrelid='public.competition_result_protocol_versions'::regclass and contype='f' and confdeltype='r'")).rows[0].n!==1)throw Error("T4 history not immutable/restricted");
await db.query("select set_config('request.jwt.claim.sub',$1,false)",["00000000-0000-4000-8000-000000000099"]);await db.exec("set role authenticated");
try{await db.query("select ffto_admin_internal.confirm_protocol_revision('{}'::jsonb)");throw Error("T4 non-admin allowed");}catch(e){if(e.code!=="42501")throw e;}finally{await db.exec("reset role");}
// T5 migration rehearsal and synthetic-only feature switch.
const t5=process.env.T5_FIXTURE==="1",t5before=await t4Snapshot(),t5wrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)"),draftSQL=await sql("news-private-drafts.sql"),ackSQL=await sql("news-protocol-acknowledgements.sql");
await db.exec(draftSQL.replace(/commit;\s*$/,"rollback;"));
await db.exec(ackSQL.replace(/commit;\s*$/,"rollback;"));
if(await t4Snapshot()!==t5before||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==t5wrapper)throw Error("T5 rollback mismatch");
await db.exec(draftSQL);await db.exec(ackSQL);
if(await t4Snapshot()!==t5before||(await db.query("select enabled from ffto_admin_internal.news_draft_control")).rows[0].enabled!==false)throw Error("T5 changed legacy data or enabled production gate");
const t5newWrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)");
if(!["protocol_revision","event_link","public.admin_revision_write","public.save_competition_result","news_protocol_ack_apply"].every(x=>t5newWrapper.includes(x)))throw Error("T5 lost prior guarded dispatch");
await db.exec(JSON.parse(t5wrapper).definition);
await db.exec("drop function ffto_admin_internal.news_protocol_ack_apply(bigint,jsonb); drop function public.news_protocol_options(bigint,bigint); drop function ffto_admin_internal.news_protocol_public_rows(bigint); drop table ffto_admin_internal.news_protocol_acknowledgements; drop function public.news_draft_save(text,bigint,uuid,timestamptz,jsonb); drop function public.news_draft_read(text,bigint); drop function ffto_admin_internal.news_draft_actor(text); drop table ffto_admin_internal.news_draft_versions; drop table ffto_admin_internal.news_draft_control;");
if(await t4Snapshot()!==t5before||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==t5wrapper)throw Error("T5 pre-write inverse mismatch");
await db.exec(draftSQL);await db.exec(ackSQL);
if(await t4Snapshot()!==t5before||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==t5newWrapper)throw Error("T5 reapply mismatch");
const requirementSQL=await sql("event-material-requirements.sql"),requirementBefore=await t4Snapshot(),requirementWrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)");
await db.exec(requirementSQL.replace(/commit;\s*$/,"rollback;"));
if(await t4Snapshot()!==requirementBefore||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==requirementWrapper)throw Error("Requirement rollback mismatch");
await db.exec(requirementSQL);
const requirementNewWrapper=await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)");
if(await t4Snapshot()!==requirementBefore||!["event_requirement","protocol_revision","event_link","news_protocol_ack_apply","public.admin_revision_write","public.save_competition_result"].every(x=>requirementNewWrapper.includes(x)))throw Error("Requirement migration changed legacy data/dispatch");
await db.exec(JSON.parse(requirementWrapper).definition);
await db.exec("drop function ffto_admin_internal.update_event_material_requirement(bigint,timestamptz,text,boolean,timestamptz);drop table public.competition_event_material_requirements;");
if(await t4Snapshot()!==requirementBefore||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==requirementWrapper)throw Error("Requirement inverse mismatch");
await db.exec(requirementSQL);
if(await t4Snapshot()!==requirementBefore||await proc("public.save_admin_operation(uuid,timestamptz,text,jsonb)")!==requirementNewWrapper)throw Error("Requirement reapply mismatch");
if(t5){await db.exec("update ffto_admin_internal.news_draft_control set enabled=true");await db.exec(`insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city) values(108,103,1,'Синтетическая скрытая строка','Омск');insert into competition_result_protocol_versions(result_id,version_no,source_sha256,source_format,confirmed_by,base_updated_at,result_updated_at,before_rows,after_rows,provenance) select id,1,repeat('a',64),'csv','${admin}',updated_at,updated_at,'[]','[]','[]' from competition_results where id in (103,104);`);}
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);await db.exec("set role authenticated");
const rows=async(q,args=[]) => (await db.query(q,args)).rows;
const port=Number(process.env.PORT||8885);if(!Number.isInteger(port)||port<1024||port>65535)throw Error("invalid port");
const origin="http://127.0.0.1:"+port,media=new Map();
const synthetics=["news-images","gallery-images","site-images","partner-logos"];
const jsAssets=new Set(["editor-markdown.js","competition-schedule.js","competition-partners.js","cover-position.js","sports-season.js","results-import.js","results-regions.js","news-blocks.js","training-schedule.js","home-content.js","protocol-revision.js"]);
const adminAssets=new Set(["shared.js","text-format.js","partners.js","cover-crop.js","calendar.js","calendar-filter.js","results-batch.js","results.js","gallery.js","home.js","news-block-editor.js","news-private-draft.js","news-media-selection.js","news-protocol-insert.js","admin.js","admin.css","results-import-template.csv","training.js","training-multi.js","home-preview.js","workspace.js","workspace.css","protocol-revision.js"]);
const mime={".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".html":"text/html; charset=utf-8",".png":"image/png",".webp":"image/webp",".csv":"text/csv; charset=utf-8",".svg":"image/svg+xml"};
const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'self'; frame-ancestors 'none'";
const pixel=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==","base64");
let lostResult=false,lostTraining=false,lostRequirement=false,queue=Promise.resolve();
async function bytes(req,max=2_000_000){let chunks=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>max)throw Error("fixture request too large");chunks.push(chunk);}return Buffer.concat(chunks);}
const dataOf=async(q,args)=> (await rows(q,args))[0]?.data;
// Fixture-only adapter: production A9 still validates the actual storage public URL and object.
// The browser receives loopback URLs exclusively; no synthetic hostname can be contacted.
const fixtureHomeURL=path=>origin+"/fixture-media?"+new URLSearchParams({bucket:"site-images",path});
const canonicalHomeURL=path=>"https://fixture-project.supabase.co/storage/v1/object/public/site-images/"+path;
function homePayload(payload){const fields=payload?.table==="home_content"&&payload.fields,path=fields?.hero_image_path;if(path&&fields.hero_image_url===fixtureHomeURL(path)&&media.has("site-images/"+path))return {...payload,fields:{...fields,hero_image_url:canonicalHomeURL(path)}};return payload;}
function homeRead(row){return row.hero_image_path&&row.hero_image_url===canonicalHomeURL(row.hero_image_path)?{...row,hero_image_url:fixtureHomeURL(row.hero_image_path)}:row;}

const server=http.createServer((req,res)=>{
 const run=async()=>{
  res.setHeader("Content-Security-Policy",req.url?.split("?")[0]==="/admin/home-preview.html"?csp.replace("frame-ancestors 'none'","frame-ancestors 'self'"):csp);res.setHeader("Cache-Control","no-store");res.setHeader("X-Robots-Tag","noindex,nofollow");res.setHeader("Referrer-Policy","no-referrer");res.setHeader("X-Content-Type-Options","nosniff");
  const send=(status,body,type="application/json; charset=utf-8")=>{res.writeHead(status,{"Content-Type":type});res.end(type.startsWith("application/json")?JSON.stringify(body):body);};
  if(req.headers.host!=="127.0.0.1:"+port)return send(403,{error:"loopback only"});
  const url=new URL(req.url,origin),p=url.pathname;
  const allowedPost=req.headers.origin===origin;
  try{
   if(req.method==="GET"&&p==="/api/fixture"){
    const table=url.searchParams.get("table");let data;
    if(table==="competition_results")data=(await rows(`select to_jsonb(r)||jsonb_build_object('entries',coalesce((select jsonb_agg(to_jsonb(e) order by e.sort_order,e.id) from competition_result_entries e where e.competition_result_id=r.id),'[]'),'history',coalesce((select jsonb_agg(to_jsonb(h)) from competition_result_text_history h where h.competition_result_id=r.id),'[]')) data from competition_results r order by r.competition_date desc`)).map(x=>x.data);
    else if(table==="competition_partners")data=(await rows("select to_jsonb(p)||jsonb_build_object('events',coalesce((select jsonb_agg(jsonb_build_object('event_id',ep.event_id)) from competition_event_partners ep where ep.partner_id=p.id),'[]')) data from competition_partners p")).map(x=>x.data);
    else if(["admin_users","news","news_photos","competition_events","gallery_albums","gallery_photos","home_content","competition_event_partners","competition_event_news","competition_event_material_requirements","competition_result_protocol_versions","training_slots","training_exceptions"].includes(table))
      data=(await rows("select to_jsonb(t) data from public."+table+" t")).map(x=>x.data);
    else return send(404,{data:null,error:{message:"Раздел недоступен на локальном стенде"}});
    if(table==="home_content")data=data.map(homeRead);
    return send(200,{data,error:null});
   }
   if(req.method==="POST"&&p==="/api/rpc"){
    if(!allowedPost)return send(403,{error:"origin denied"});
    const {name,args}=JSON.parse(await bytes(req));let data;
    if(name==="preview_competition_result_scope")data=await dataOf("select public.preview_competition_result_scope($1,$2::jsonb,$3::jsonb,$4::bigint[]) data",[args.p_id,JSON.stringify(args.p_result),JSON.stringify(args.p_entries),args.p_removed_ids]);
    else if(name==="news_protocol_options")data=await dataOf("select public.news_protocol_options($1,$2) data",[args.p_news_id,args.p_event_id]);
    else if(t5&&name==="news_draft_read")data=await dataOf("select public.news_draft_read($1,$2) data",[args.p_key,args.p_revision]);
    else if(t5&&name==="news_draft_save")data=await dataOf("select public.news_draft_save($1,$2,$3,$4,$5::jsonb) data",[args.p_key,args.p_expected,args.p_request,args.p_article_version,JSON.stringify(args.p_snapshot)]);
    else if(["save_admin_operation","admin_operation_receipt"].includes(name)){
      data=await dataOf("select public."+name+"($1,$2,$3,$4::jsonb) data",[args.p_request_id,args.p_started_at,args.p_operation,JSON.stringify(homePayload(args.p_payload))]);
      if(lostRequirement&&name==="save_admin_operation"&&args.p_operation==="event_requirement"){lostRequirement=false;return send(200,{data:null,error:{message:"Имитация: ответ потерян после успешной локальной отметки"}});}
      if(lostResult&&name==="save_admin_operation"&&args.p_operation==="result"){lostResult=false;return send(200,{data:null,error:{message:"Имитация: ответ потерян после успешной локальной записи"}});}
    }else if(name==="training_day_change"){
      data=await dataOf("select public.training_day_change($1,$2,$3,$4::jsonb,$5::uuid) data",[args.p_day,args.p_action,args.p_reason,args.p_expected==null?null:JSON.stringify(args.p_expected),args.p_request??null]);
      if(lostTraining&&args.p_request){lostTraining=false;return send(200,{data:null,error:{message:"Имитация: ответ потерян после успешной локальной отмены"}});}
    }else if(name==="training_day_batches")data=await rows("select day::text,members,restorable from public.training_day_batches($1,$2)",[args.p_from,args.p_to]);
    else if(name==="training_day_request_status")data=await rows("select request_id,day::text,action,saved,delivery from public.training_day_request_status($1::uuid[])",[args.p_requests]);
    else if(name==="change_training")data=await dataOf("select public.change_training($1,$2,$3,$4,$5,$6,$7) data",[args.p_slot_id,args.p_original_date,args.p_action??args.p_status,args.p_revision,args.p_moved_date??null,args.p_moved_time??null,args.p_reason??null]);
    else return send(403,{data:null,error:{message:"Операция недоступна на локальном стенде"}});
    return send(200,{data,error:null});
   }
   if(req.method==="POST"&&p==="/api/fault"){
    if(!allowedPost||process.env.T2_TEST_FAULTS!=="1"&&process.env.T3_TEST_FAULTS!=="1")return send(403,{error:"disabled"});
    const {mode}=JSON.parse(await bytes(req));if(mode==="lost-result")lostResult=true;else if(mode==="lost-training")lostTraining=true;else if(mode==="lost-requirement")lostRequirement=true;else return send(400,{error:"invalid fault"});return send(200,{ok:true});
   }
   if(p==="/api/storage"||p==="/fixture-media"){
    const bucket=url.searchParams.get("bucket"),name=url.searchParams.get("path")||"",key=bucket+"/"+name;
    if(!synthetics.includes(bucket)||!name.startsWith(admin+"/")||name.includes("..")||name.length>1000)return send(403,{error:"fixture path denied"});
    if(p==="/fixture-media"&&req.method==="GET"){
      const item=media.get(key);return item?send(200,item.data,item.type):send(404,{error:"not found"});
    }
    if(req.method==="POST"){
      if(!allowedPost)return send(403,{error:"origin denied"});const type=req.headers["content-type"];
      if(!["image/png","image/jpeg","image/webp"].includes(type))return send(400,{error:{message:"fixture image only"}});
      if(media.has(key))return send(200,{error:{message:"Объект уже существует"}});
      const data=await bytes(req,5*1024*1024);
      if(bucket==="site-images"){
       await db.exec("reset role");try{await db.query("insert into storage.objects(bucket_id,name) values($1,$2)",[bucket,name]);}finally{await db.exec("set role authenticated");}
      }
      media.set(key,{data,type});return send(200,{data:{path:name}});
    }
    if(req.method==="GET"){
      const search=url.searchParams.get("search")||"";
      return send(200,{data:[...media.entries()].filter(([k])=>k.startsWith(key+"/")).map(([k,entry])=>({name:k.split("/").at(-1),metadata:{size:entry.data.length}})).filter(x=>x.name.includes(search))});
    }
    return send(405,{error:"Storage delete unavailable"});
   }
   if(req.method!=="GET"&&req.method!=="HEAD")return send(405,{error:"method denied"});
   if(p==="/"){res.writeHead(302,{Location:"/admin/#desk"});return res.end();}
   if(p==="/admin/"||p==="/admin/index.html"){
    let html=await readFile(path.join(root,"admin/index.html"),"utf8");
    html=html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,"").replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g,(tag,src)=>{
     const base=src.split("?")[0].split("/").pop();
     if(src.startsWith("https://cdn.jsdelivr.net/npm/@supabase"))return '<script defer src="/fixture-client.js"></script>';
     if(base==="supabase-config.js")return "";
     return adminAssets.has(base)||jsAssets.has(base)?tag:"";
    }).replace('<main class="admin-main">','<main class="admin-main"><p class="message" role="status">ЛОКАЛЬНЫЙ СТЕНД '+(t5?'A1–A9':'A1+A2+A3+A4+A7+A8+A9')+' — только синтетические данные. Не выбирайте реальные фото/ПД. Сброс при перезапуске; рабочая БД, сайт, MAX и настоящая публикация отключены; статусы только имитация.</p>')
    .replace('href="../">Открыть сайт','href="/admin/#desk">Локальный стенд').replace('href="../" aria-label="Перейти на основной сайт"','href="/admin/#desk" aria-label="Локальный стенд"');
    return send(200,html,mime[".html"]);
   }
   if(p==="/admin/home-preview.html")return send(200,await readFile(path.join(root,"admin/home-preview.html")),mime[".html"]);
   if(p==="/index.html"){
      // Only the two public template blocks, no scripts/config, unrelated actual content or network.
      const publicHTML=await readFile(path.join(root,"index.html"),"utf8");
      const blocks=[/\<section class="home-hero"[\s\S]*?<\/section>/,/<section class="section wrap about-split"[\s\S]*?<\/section>/].map(re=>publicHTML.match(re)?.[0]);
      if(blocks.some(x=>!x))return send(500,{error:"fixture template missing"});
      return send(200,'<!doctype html><html lang="ru"><body>'+blocks.join('')+'</body></html>',mime[".html"]);
   }
   if(p==="/images/life/master-skiy-fencing-20261214.webp")return send(200,pixel,"image/png");
   if(p==="/fixture-client.js")return send(200,(await readFile(new URL("./t2-preview-client.js",import.meta.url),"utf8"))+(t5?"\nObject.assign(window.SUPABASE_CONFIG,{newsDraftSync:true,unifiedMedia:true});":""),mime[".js"]);
   if(p==="/fixture-image.png")return send(200,pixel,"image/png");
   const base=path.posix.basename(p),allowed=(p==="/admin/"+base&&adminAssets.has(base))||(p==="/js/"+base&&(jsAssets.has(base)||["news-blocks.css","news-cover.css","event-phase.css","ux-navigation.css","final-news-home.css"].includes(base)))||p==="/styles.css"||p==="/training/training.css"||p==="/images/icons/arrow-right.svg"||/^\/images\/logo\/logoffto(?:-16)?\.png$/.test(p)||/^\/images\/logo\/ffto-emblem-tgpu-(144|480|640)\.webp$/.test(p);
   if(!allowed)return send(404,{error:"fixture resource unavailable"});
   return send(200,await readFile(path.join(root,p)),mime[path.extname(p)]||"application/octet-stream");
  }catch(e){return send(200,{data:null,error:{message:e.message,code:e.code||"FIXTURE"}});}
 };
 queue=queue.then(run,run);
});
server.listen(port,"127.0.0.1",()=>console.log("Combined isolated preview: "+origin+"/admin/#desk"));
const stop=()=>server.close(async()=>{await db.close();process.exit(0);});process.on("SIGINT",stop);process.on("SIGTERM",stop);

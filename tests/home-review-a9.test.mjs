import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const load=name=>readFile(new URL('../supabase/'+name,import.meta.url),'utf8');
test('A9: reviewed existing photo description via A2 receipt/CAS, no direct bypass and no media deletion',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key);create schema storage;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;grant usage on schema storage to authenticated;grant select,insert,delete on storage.objects to authenticated;`);
 const actor='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',visitor='10000000-0000-4000-8000-000000000003';
 for(const m of ['setup.sql','site-admin-extension.sql','news-multiple-photos.sql','cover-position.sql','news-blocks.sql','news-cover-fit.sql','results-structured-data.sql','gallery-event-link.sql','competition-partners.sql','results-other-participants.sql','results-atomic-save.sql','results-scope-import.sql','results-away-region.sql','results-organizer-preview.sql','admin-safety.sql'])await db.exec(await load(m));
 await db.query('insert into auth.users values($1),($2),($3)',[actor,other,visitor]);await db.query('insert into public.admin_users(user_id) values($1),($2)',[actor,other]);
 const oldPath=actor+'/home/old.png',newPath=actor+'/home/new-123.png',url=path=>'https://fixture.supabase.co/storage/v1/object/public/site-images/'+path;
 await db.query("insert into storage.objects(bucket_id,name) values('site-images',$1),('site-images',$2)",[oldPath,newPath]);
 await db.query("update home_content set hero_title='Синтетическая главная',hero_image_alt='Старое описание',hero_image_path=$1,hero_image_url=$2,about_eyebrow='Неизменяемый надзаголовок' where id=1",[oldPath,url(oldPath)]);
 const snap=async()=> (await db.query('select to_jsonb(h) data from home_content h where id=1')).rows[0].data;
 const before=await snap(),oldDef=(await db.query("select pg_get_functiondef('public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)'::regprocedure) d")).rows[0].d;
 const migration=await load('admin-home-review.sql');await db.exec(migration.replace(/commit;\s*$/,'rollback;'));assert.deepEqual(await snap(),before);assert.equal((await db.query("select pg_get_functiondef('public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean)'::regprocedure) d")).rows[0].d,oldDef);assert.equal((await db.query("select has_table_privilege('authenticated','public.home_content','UPDATE') v")).rows[0].v,true);
 await db.exec(migration);assert.deepEqual(await snap(),before);assert.equal((await db.query("select has_table_privilege('authenticated','public.home_content','UPDATE') v")).rows[0].v,false);
 async function as(role,id,fn){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+role);try{return await fn();}finally{await db.exec('reset role');}}
 const admin=fn=>as('authenticated',actor,fn),admin2=fn=>as('authenticated',other,fn);
 const request=(fields,version=before.updated_at,table='home_content',id=1)=>({uuid:randomUUID(),start:new Date().toISOString(),payload:{table,id,expected:version,fields,delete:false}});
 const save=r=>db.query("select public.save_admin_operation($1,$2,'revision',$3::jsonb) result",[r.uuid,r.start,JSON.stringify(r.payload)]).then(r=>r.rows[0].result);
 await assert.rejects(as('anon',null,()=>save(request({hero_image_alt:'wrong'}))),{code:'42501'});await assert.rejects(as('authenticated',visitor,()=>save(request({hero_image_alt:'wrong'}))),{code:'42501'});
 await assert.rejects(admin(()=>db.exec("update home_content set hero_image_alt='Bypass' where id=1")),{code:'42501'});
 const captionRequest=request({hero_image_alt:'Проверенная подпись'}),caption=await admin(()=>save(captionRequest));assert.deepEqual(await admin(()=>save(captionRequest)),caption);assert.equal((await snap()).hero_image_alt,'Проверенная подпись');
 await assert.rejects(admin2(()=>save(request({hero_image_alt:'Старая версия'}))),{code:'PT409'});
 const image={hero_image_url:url(newPath),hero_image_path:newPath,hero_image_alt:'Новое описание'};const rev=caption.updated_at;
 for(const fields of [image,{...image,hero_image_reviewed:true,hero_image_alt:''},{...image,hero_image_reviewed:true,hero_image_url:'https://external.invalid/x.png'},{...image,hero_image_reviewed:true,hero_image_path:actor+'/home/missing.png',hero_image_url:url(actor+'/home/missing.png')},{hero_image_alt:'Тест',about_eyebrow:'Не разрешено'}]){
   await assert.rejects(admin(()=>save(request(fields,rev))),{code:'22023'});assert.equal((await snap()).updated_at,rev);
 }
 const imageReq=request({...image,hero_image_reviewed:true},rev);const saved=await admin(()=>save(imageReq));assert.deepEqual(saved.retired_paths,[oldPath]);assert.deepEqual(await admin(()=>save(imageReq)),saved);
 const final=await snap();assert.equal(final.hero_image_alt,'Новое описание');assert.equal(final.hero_image_path,newPath);assert.equal(final.about_eyebrow,before.about_eyebrow);assert.equal(final.hero_title,before.hero_title);
 assert.equal((await db.query("select count(*)::int n from storage.objects where bucket_id='site-images'")).rows[0].n,2);
 assert.equal((await db.query("select count(*)::int n from ffto_admin_internal.admin_retired_assets where bucket='site-images' and path=$1",[oldPath])).rows[0].n,1);
 assert.equal((await as('anon',null,()=>db.query('select hero_image_alt from home_content'))).rows[0].hero_image_alt,'Новое описание');
 // Non-home revision dispatch remains the exact previous A2 behavior.
 const gallery=await admin(()=>save(request({title:'Синтетический альбом',published:false},null,'gallery_albums',null)));assert(gallery.id);
});

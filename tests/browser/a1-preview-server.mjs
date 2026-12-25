// Local fixture only: in-memory PostgreSQL, loopback, no production config or outbound calls.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
const { PGlite } = await import(process.env.PGLITE_MODULE ?? '@electric-sql/pglite');
const db = new PGlite();
const admin='00000000-0000-4000-8000-000000000001';
const sql = file => readFile(path.join(root,'supabase',file),'utf8');
await db.exec(`create role anon; create role authenticated; create schema auth; grant usage on schema auth to authenticated;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  create table auth.users(id uuid primary key); create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(bucket_id text);`);
for (const name of ['setup.sql','site-admin-extension.sql','results-structured-data.sql','results-other-participants.sql','calendar-flexible-dates.sql','calendar-public-status.sql']) await db.exec(await sql(name));
await db.exec(`insert into auth.users values ('${admin}'); insert into admin_users(user_id) values ('${admin}');
  insert into competition_events(id,title,start_date,published,location) values
  (101,'Тестовый турнир — тип ещё не установлен','2026-12-20',true,'Томск'),
  (102,'Тестовый турнир — подтверждённый выезд','2026-12-21',true,'Томск'),
  (103,'Тестовый турнир — подтверждённый ФФТО','2026-12-22',true,'Омск');
  insert into competition_results(id,competition_date,title,published,event_id,result_text) values
  (101,'2026-12-20','Архивный тестовый протокол',true,101,''),
  (102,'2026-12-20','Старый второй тестовый протокол',true,101,'');
  insert into competition_result_entries(id,competition_result_id,place,participant_name) values
  (101,101,1,'Тестовый участник А'),(102,101,8,'Тестовый участник Б'),(103,101,9,'Тестовый участник В'),(104,102,2,'Тестовая команда Г');
  select setval('competition_results_id_seq',1000); select setval('competition_result_entries_id_seq',1000);`);
for(const name of ['results-atomic-save.sql','results-scope-import.sql','results-away-region.sql']) await db.exec(await sql(name));
await db.exec(`update competition_result_entries set participant_city='Томская область' where id=101;
  update competition_result_entries set participant_city='Омск' where id=102;
  update competition_result_entries set participant_city='Томск' where id=103;
  update competition_result_entries set participant_city='Томск / Омск' where id=104;
  insert into competition_results(id,competition_date,title,published,event_id,result_text,result_scope) values
  (103,'2026-12-21','Тестовый выезд',true,102,'','away'),(104,'2026-12-22','Тестовый ФФТО',true,103,'','ffto');
  insert into competition_result_entries(id,competition_result_id,place,participant_name,participant_city) values
  (105,103,3,'Тестовая спортсменка Д','Томск'),(106,103,9,'Тестовый спортсмен Е','Томская область'),(107,104,3,'Тестовая спортсменка Ж','Омск');`);
await db.exec(await sql(process.env.A1_MIGRATION ?? 'results-organizer-preview.sql'));
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
await db.exec('set role authenticated');
const rows=async (query,args=[]) => (await db.query(query,args)).rows;
const payload=async (req) => { let count=0, data=''; for await(const chunk of req){count+=chunk.length;if(count>2_000_000)throw Error('fixture request too large');data+=chunk;}return JSON.parse(data); };
const jsAssets=new Set(['editor-markdown.js','sports-season.js','results-import.js','results-regions.js','competition-schedule.js']);
const adminAssets=new Set(['results.js','results-batch.js','calendar-filter.js','calendar.js','text-format.js','admin.css','results-import-template.csv']);
const mime={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.webp':'image/webp','.csv':'text/csv; charset=utf-8','.html':'text/html; charset=utf-8'};
const port=Number(process.env.PORT||8884); if(!Number.isInteger(port)||port<1024||port>65535)throw Error('invalid port');
const csp="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
let queue=Promise.resolve();
const server=http.createServer((req,res)=>{
  const run=async()=>{
    res.setHeader('Content-Security-Policy',csp);res.setHeader('Cache-Control','no-store');res.setHeader('X-Robots-Tag','noindex,nofollow');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
    const send=(status,body,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type});res.end(type.startsWith('application/json')?JSON.stringify(body):body);};
    if(req.headers.host!==`127.0.0.1:${port}`&&req.headers.host!==`localhost:${port}`)return send(403,{error:'loopback only'});
    const url=new URL(req.url,`http://127.0.0.1:${port}`), p=url.pathname;
    try {
      if(p==='/api/fixture'&&req.method==='GET'){
        let data;switch(url.searchParams.get('table')){
          case 'competition_events':data=(await rows('select * from competition_events order by start_date desc')).map(r=>({...r,start_date:r.start_date?.toISOString().slice(0,10),end_date:r.end_date?.toISOString().slice(0,10)||null,sort_date:r.sort_date?.toISOString().slice(0,10)}));break;
          case 'competition_results':data=await rows(`select r.*,coalesce((select jsonb_agg(to_jsonb(e) order by e.sort_order,e.id) from competition_result_entries e where e.competition_result_id=r.id),'[]') entries,coalesce((select jsonb_agg(to_jsonb(h)) from competition_result_text_history h where h.competition_result_id=r.id),'[]') history from competition_results r order by r.competition_date desc`);data=data.map(r=>({...r,competition_date:r.competition_date?.toISOString().slice(0,10)}));break;
          case 'news':data=[];break;
          default:return send(404,{error:'fixture table unavailable'});
        }return send(200,{data,error:null});
      }
      if(p==='/api/rpc'&&req.method==='POST'){
        if(req.headers.origin!==`http://${req.headers.host}`)return send(403,{error:'origin denied'});
        const {name,args}=await payload(req); let data;
        if(name==='preview_competition_result_scope')data=(await rows('select public.preview_competition_result_scope($1,$2::jsonb,$3::jsonb,$4::bigint[]) as data',[args.p_id,JSON.stringify(args.p_result),JSON.stringify(args.p_entries),args.p_removed_ids]))[0].data;
        else if(name==='save_competition_result')data=(await rows('select public.save_competition_result($1,$2,$3::jsonb,$4::jsonb,$5::bigint[],$6) as data',[args.p_id,args.p_expected_updated_at,JSON.stringify(args.p_result),JSON.stringify(args.p_entries),args.p_removed_ids,args.p_scope_confirmation??null]))[0].data;
        else return send(403,{data:null,error:{message:'Только локальный протокол, операция запрещена'}});
        return send(200,{data,error:null});
      }
      if(req.method!=='GET'&&req.method!=='HEAD')return send(405,{error:'method denied'});
      if(p==='/'){res.writeHead(302,{Location:'/admin/#results'});return res.end();}
      if(p==='/admin/'||p==='/admin/index.html'){
        let html=await readFile(path.join(root,'admin/index.html'),'utf8');
        html=html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'').replace(/<script[^>]+src="([^"]+)"[^>]*><\/script>/g,(tag,src)=>{const base=src.split('?')[0].split('/').pop();return adminAssets.has(base)&&base.startsWith('results')||jsAssets.has(base)?tag:'';});
        html=html.replace('</head>','<script defer src="/fixture-client.js"></script></head>');
        // Fixture installs SiteAdmin before the real results modules evaluate.
        html=html.replace('<script defer src="/fixture-client.js"></script>','').replace(/<script defer src="(?:\.\.\/)?js\/editor-markdown\.js"/, '<script defer src="/fixture-client.js"></script><script defer src="../js/editor-markdown.js"');
        html=html.replace('<main class="admin-main">','<main class="admin-main"><p class="message" role="status">ЛОКАЛЬНЫЙ СТЕНД A1 — только синтетические данные, сброс при перезапуске. Публикации и MAX отключены.</p>');
        html=html.replace('href="../">Открыть сайт','href="/admin/#results">Локальный стенд').replace('href="../" aria-label="Перейти на основной сайт"','href="/admin/#results" aria-label="Локальный стенд"');
        html=html.replace(/<a class="admin-nav-link"[^>]+data-section-link="(?!results")[^"]+"[^>]*>[^<]*<\/a>/g,'');
        return send(200,html,mime['.html']);
      }
      if(p==='/fixture-client.js')return send(200,await readFile(new URL('./a1-preview-client.js',import.meta.url)),mime['.js']);
      const base=path.posix.basename(p), allowed=(p===`/admin/${base}`&&adminAssets.has(base))||(p===`/js/${base}`&&(jsAssets.has(base)||['news-blocks.css','news-cover.css'].includes(base)))||p==='/training/training.css'||/^\/images\/logo\/logoffto(?:-16)?\.png$/.test(p)||p==='/images/logo/ffto-emblem-tgpu-144.webp';
      if(!allowed)return send(404,{error:'fixture resource unavailable'});
      return send(200,await readFile(path.join(root,p)),mime[path.extname(p)]||'application/octet-stream');
    }catch(e){return send(200,{data:null,error:{message:e.message,code:e.code||'FIXTURE'}});}
  };
  queue=queue.then(run,run);
});
server.listen(port,'127.0.0.1',()=>console.log(`A1 isolated fixture: http://127.0.0.1:${port}/admin/#results`));
const stop=()=>server.close(async()=>{await db.close();process.exit(0);});process.on('SIGINT',stop);process.on('SIGTERM',stop);

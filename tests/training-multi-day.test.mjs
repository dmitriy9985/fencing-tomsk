import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const read=f=>readFile(new URL(f,import.meta.url),'utf8');
const admin='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222';
const days=['2035-01-01','2035-01-02','2035-01-03'];
test('T6: optional reason, exact per-date counts and partial retry; no MAX, transactional rollback, private reconciliation',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role;create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.admin_users(user_id uuid primary key);insert into public.admin_users values('${admin}');`);
 for(const f of ['../supabase/training-schedule.sql','./fixtures/training-max.sql','../supabase/training-day-actions.sql','../supabase/training-notification-format.sql'])await db.exec(await read(f));
 const snapshot=async()=> (await db.query(`select (select jsonb_agg(to_jsonb(x) order by id) from training_slots x) slots,(select jsonb_agg(to_jsonb(x) order by slot_id,original_date) from training_exceptions x) exceptions,(select jsonb_agg(to_jsonb(x) order by id) from ffto_training_private.training_day_batches x)batches,(select jsonb_agg(to_jsonb(x) order by id) from ffto_training_private.max_notifications x)queue`)).rows[0];
 const before=await snapshot();const migration=await read('../supabase/training-multi-day-preview.sql');const old=(await db.query("select pg_get_functiondef('ffto_training_private.training_day_change(date,text,text,jsonb,uuid)'::regprocedure) d")).rows[0].d;
 await db.exec(migration.replace(/commit;\s*$/,'rollback;'));assert.deepEqual(await snapshot(),before);assert.equal((await db.query("select pg_get_functiondef('ffto_training_private.training_day_change(date,text,text,jsonb,uuid)'::regprocedure) d")).rows[0].d,old);
 await db.exec(migration);assert.deepEqual(await snapshot(),before);
 // Before any new write, an exact inverse can restore the prior RPC and remove the new read API.
 await db.exec(await read('../supabase/training-notification-format.sql'));
 await db.exec('drop function public.training_day_request_status(uuid[])');
 assert.deepEqual(await snapshot(),before);assert.equal((await db.query("select pg_get_functiondef('ffto_training_private.training_day_change(date,text,text,jsonb,uuid)'::regprocedure) d")).rows[0].d,old);
 await db.exec(migration);assert.deepEqual(await snapshot(),before);
 const as=async(role,user,fn)=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user||'']);await db.exec('set role '+role);try{return await fn();}finally{await db.exec('reset role');}};
 const editor=fn=>as('authenticated',admin,fn);
 const run=async(day,action='cancel',reason=null,expected=null,id=null)=>(await db.query('select public.training_day_change($1,$2,$3,$4,$5) response',[day,action,reason,expected,id])).rows[0].response;
 const state=ids=>db.query('select * from public.training_day_request_status($1::uuid[]) order by day',[ids]).then(r=>r.rows);
 const queue=()=>db.query("select id,state,reason from ffto_training_private.max_notifications where reason like 'FFTO-DAY-V1%' order by created_at,id").then(r=>r.rows);
 const ids=days.map(()=>randomUUID());
 await assert.rejects(as('anon','',()=>state(ids)),{code:'42501'});await assert.rejects(as('authenticated',other,()=>state(ids)),{code:'42501'});
 await assert.rejects(editor(()=>run('1990-01-01')),{code:'22023'});
 const reviewed=[];for(const day of days){const v=await editor(()=>run(day));assert.equal(v.notice_count,1);assert(v.count>0);assert(v.restore_before);assert.doesNotMatch(v.message,/Причина:/);reviewed.push(v);}
 assert.deepEqual(await snapshot(),before);
 // Another administrator changes just the middle day. The other two can commit.
 await editor(()=>db.query("select public.change_training('morning-1',$1,'moved',0,'2035-01-06','11:30','Тест')",[days[1]]));
 const successes=[];for(const i of [0,2]){const v=await editor(()=>run(days[i],'cancel',null,reviewed[i].expected,ids[i]));assert.equal(v.queued,true);successes.push(v);}
 await assert.rejects(editor(()=>run(days[1],'cancel',null,reviewed[1].expected,ids[1])),{code:'40001'});
 assert.equal((await queue()).length,2);const recon=await editor(()=>state(ids));assert.equal(recon.filter(x=>x.saved).length,2);assert.equal(recon.find(x=>!x.saved).delivery,'not_found');
 const newer=await editor(()=>run(days[1]));assert.equal(newer.skipped_moved_out,1);assert.equal(newer.notice_count,1);await editor(()=>run(days[1],'cancel',null,newer.expected,ids[1]));assert.equal((await queue()).length,3);
 assert.deepEqual(await editor(()=>run(days[0],'cancel',null,reviewed[0].expected,ids[0])),{saved:true,repeated:true});assert.equal((await queue()).length,3);
 const q=(await queue())[0];await db.query("update ffto_training_private.max_notifications set state='unknown' where id=$1",[q.id]);assert.equal((await editor(()=>state([ids[0]])))[0].delivery,'unknown');
 // Pending cancellation may be superseded without a new message; if claimed after preview,
 // the new notice count requires a fresh preview before any restore is applied.
 const r0=await editor(()=>run(days[2],'restore'));assert.equal(r0.notice_count,0);
 await db.query("update ffto_training_private.max_notifications n set state='sent' from ffto_training_private.training_day_batches b where b.id=$1 and n.id=b.cancel_notification_id",[ids[2]]);
 const restoreId=randomUUID();await assert.rejects(editor(()=>run(days[2],'restore',null,r0.expected,restoreId)),{code:'40001'});
 const r1=await editor(()=>run(days[2],'restore'));assert.equal(r1.notice_count,1);const saved=await editor(()=>run(days[2],'restore',null,r1.expected,restoreId));assert.equal(saved.queued,true);assert.equal((await queue()).length,4);
 assert.equal((await editor(()=>state([restoreId])))[0].delivery,'queued');assert.equal((await editor(()=>state([restoreId])))[0].action,'restore');
 assert.deepEqual(await editor(()=>run(days[2],'restore',null,r1.expected,restoreId)),{saved:true,repeated:true});assert.equal((await queue()).length,4);
 assert.equal((await db.query("select status,moved_date::text from training_exceptions where slot_id='morning-1' and original_date=$1",[days[1]])).rows[0].status,'moved');
 await db.exec("update ffto_training_private.max_dispatch_control set active_since=clock_timestamp()+interval '1 day'");
 const quiet=await editor(()=>run('2035-01-04'));assert.equal(quiet.notice_count,0);const quietId=randomUUID();
 assert.equal((await editor(()=>run('2035-01-04','cancel',null,quiet.expected,quietId))).queued,false);
 assert.equal((await editor(()=>state([quietId])))[0].delivery,'saved');assert.equal((await queue()).length,4);
 await db.query("update ffto_training_private.max_notifications n set state='rejected' from ffto_training_private.training_day_batches b where b.id=$1 and n.id=b.cancel_notification_id",[ids[1]]);
 assert.equal((await editor(()=>state([ids[1]])))[0].delivery,'error');

});

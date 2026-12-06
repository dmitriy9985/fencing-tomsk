import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const day = "2035-01-01";
const tomorrow = "2035-01-02";
const admin = "11111111-1111-1111-1111-111111111111";
const other = "22222222-2222-2222-2222-222222222222";
const read = path => readFile(new URL(path, import.meta.url), "utf8");
const batch = async (db, action, reason = null, expected = null, req = null, date = day) =>
  (await db.query("select public.training_day_change($1,$2,$3,$4,$5) as response",
    [date, action, reason, expected, req])).rows[0].response;
const individual = (db, slot, date, status, revision, moved = null, time = null, reason = null) =>
  db.query("select * from public.change_training($1,$2,$3,$4,$5,$6,$7)", [slot, date, status, revision, moved, time, reason]);
const queue = async db => (await db.query("select id,status,state,reason from ffto_training_private.max_notifications order by created_at,id")).rows;
const byBatch = entries => entries.filter(row => row.reason?.startsWith("FFTO-DAY-V1\n"));

test("day RPC preserves existing exceptions, reuses the deployed claim and restores only batch rows", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create function auth.uid() returns uuid language sql as
    $$select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid$$;
    create table public.admin_users(user_id uuid primary key);
    insert into public.admin_users values ('${admin}');`);
  await db.exec(await read("../supabase/training-schedule.sql"));
  await db.exec(await read("./fixtures/training-max.sql"));
  await db.exec(await read("../supabase/training-day-actions.sql"));
  await db.exec(await read("../supabase/training-notification-format.sql"));

  await db.exec("set role anon");
  await assert.rejects(batch(db, "cancel", "Турнир"), { code: "42501" });
  await assert.rejects(db.query("select * from public.training_day_batches($1,$1)", [day]), {code:"42501"});
  await db.exec(`set role authenticated; set request.jwt.claim.sub = '${other}'`);
  await assert.rejects(batch(db,"cancel","Турнир"),{code:"42501"});
  await assert.rejects(db.query("select * from ffto_training_private.training_day_batches"),{code:"42501"});
  await assert.rejects(db.query("select * from public.training_day_batches($1,$1)", [day]), {code:"42501"});
  await db.exec(`set request.jwt.claim.sub = '${admin}'`);
  await assert.rejects(batch(db,"cancel","Турнир",null,null,"1990-01-01"),{code:"22023"});
  await assert.rejects(batch(db,"cancel"," "),{code:"22023"});
  await db.exec("reset role");
  assert.equal((await queue(db)).length,0);

  await db.exec("set role authenticated");
  await individual(db,"morning-2",day,"cancelled",0);
  await individual(db,"afternoon",day,"moved",0,"2035-01-03","20:00","Зал занят\n  после 15:00");
  const stale = await batch(db,"cancel","Турнир");
  await individual(db,"evening",tomorrow,"moved",0,day,"19:30","Зал занят");
  await assert.rejects(batch(db,"cancel","Турнир",stale.expected,randomUUID()),{code:"40001"});
  const reason = "Выходной после соревнований";
  const preview = await batch(db,"cancel",reason);
  assert.equal(preview.count,3);
  assert.match(preview.message,/19:30–21:30/);
  assert.match(preview.message,/Понедельник, 1 января/);
  assert.match(preview.message,/Причина: Выходной после соревнований/);
  assert.doesNotMatch(preview.message,/Все тренировки отменены|Время Томска|09:00|15:00/);
  const cancelId=randomUUID();
  const saved=await batch(db,"cancel",reason,preview.expected,cancelId);
  assert.deepEqual(saved,{saved:true,message:preview.message,queued:true});
  assert.deepEqual(await batch(db,"cancel",reason,preview.expected,cancelId),{saved:true,repeated:true});
  await assert.rejects(batch(db,"cancel","Другая причина",preview.expected,cancelId),{code:"22023"});
  await assert.rejects(batch(db,"cancel","Турнир"),{code:"22023"});
  await assert.rejects(individual(db,"morning-1",day,"regular",1),{code:"22023"});

  await assert.rejects(individual(db,"morning-1",day,"moved",1,tomorrow,"07:00"),{code:"22023"});

  const [state]=(await db.query("select * from public.training_day_batches($1,$1)",[day])).rows;
  assert.equal(state.restorable,true);
  assert.deepEqual(state.members.map(m=>m.slot_id),["morning-1","monday-evening","evening"]);
  await db.exec("reset role");
  let rows=await queue(db);
  assert.equal(byBatch(rows).length,1);
  assert(rows.some(row => row.status === "moved" && row.reason === "Зал занят после 15:00"));
  const safeReason = (await db.query("select ffto_training_private.day_batch_max_reason($1) as reason",
    ["FFTO-DAY-V1\nСлужебный префикс"])).rows[0].reason;
  assert.equal(safeReason, "FFTO-DAY-V1 Служебный префикс");
  assert.equal((await db.query("select count from ffto_training_private.wake_count")).rows[0].count,4);
  assert.equal(rows.filter(row=>row.status==="moved"&&row.state==="superseded").length,1);
  let affected=(await db.query("select slot_id,status,moved_date::text,moved_time::text,revision from training_exceptions order by slot_id")).rows;
  assert.deepEqual(affected.map(e=>[e.slot_id,e.status,e.revision]),[
    ["afternoon","moved",1],["evening","cancelled",2],["monday-evening","cancelled",1],
    ["morning-1","cancelled",1],["morning-2","cancelled",1]]);
  assert.equal(affected[1].moved_date,day);

  // Force only the current batch due, then use the unchanged sender RPC.
  await db.exec("update ffto_training_private.max_notifications set state='superseded' where reason is null or reason not like 'FFTO-DAY-V1%'");
  await db.exec("set role service_role");
  await assert.rejects(batch(db,"cancel","Турнир"),{code:"42501"});
  const claimed=(await db.query("select * from public.claim_max_training_notification(true)")).rows;
  assert.equal(claimed.length,1);
  assert.equal(claimed[0].reason,"FFTO-DAY-V1\n"+preview.message);
  assert.equal((await db.query("select * from public.claim_max_training_notification(true)")).rows.length,0);
  await db.exec("reset role");
  await db.query("update ffto_training_private.max_notifications set state='sent',lease_until=null,started_at=now()-interval '2 seconds' where id=$1",[claimed[0].id]);

  await db.exec("set role authenticated");
  const restore=await batch(db,"restore");
  const restoreId=randomUUID();
  assert.equal((await batch(db,"restore",null,restore.expected,restoreId)).queued,true);
  assert.equal((await batch(db,"restore",null,restore.expected,restoreId)).repeated,true);
  assert.equal((await db.query("select * from public.training_day_batches($1,$1)",[day])).rows.length,0);
  await db.exec("reset role");
  rows=await queue(db);
  assert.equal(byBatch(rows).length,2);
  assert.match(byBatch(rows)[1].reason,/Тренировки восстановлены/);
  assert.match(byBatch(rows)[1].reason,/19:30–21:30/);
  assert.doesNotMatch(byBatch(rows)[1].reason,/обычно|обычному|Время Томска/);
  affected=(await db.query("select slot_id,status,moved_date::text,moved_time::text,reason,revision from training_exceptions order by slot_id")).rows;
  assert.equal(affected.find(e=>e.slot_id==="morning-2").status,"cancelled");
  assert.deepEqual(affected.find(e=>e.slot_id==="evening"),{slot_id:"evening",status:"moved",moved_date:day,moved_time:"19:30:00",reason:"Зал занят",revision:3});
  assert.equal(affected.find(e=>e.slot_id==="afternoon").moved_date,"2035-01-03");

  // A conflicting existing move makes restoration fail after regular rows were
  // visited. No revisions, group status or queue rows may be partially saved.
  await db.exec("set role authenticated");
  const next=await batch(db,"cancel","Турнир");
  await batch(db,"cancel","Турнир",next.expected,randomUUID());
  await individual(db,"evening","2035-01-03","moved",0,day,"20:00");
  const blocked=await batch(db,"restore");
  await db.exec("reset role");
  const beforeRows=(await db.query("select * from public.training_exceptions order by slot_id,original_date")).rows;
  const beforeQueue=await queue(db);
  await db.exec("set role authenticated");
  await assert.rejects(batch(db,"restore",null,blocked.expected,randomUUID()),{code:"22023"});
  await db.exec("reset role");
  assert.deepEqual((await db.query("select * from public.training_exceptions order by slot_id,original_date")).rows,beforeRows);
  assert.deepEqual(await queue(db),beforeQueue);

  const normalDay="2035-01-08";
  await db.exec("set role authenticated");
  const quick=await batch(db,"cancel","Выходной после соревнований",null,null,normalDay);
  assert.equal(quick.message, "❌ Все тренировки отменены\n\nПонедельник, 8 января.\n"
    + "Причина: Выходной после соревнований\n\nРасписание: https://fencing-tomsk.ru/training/");
  assert.equal((await batch(db,"cancel","Выходной после соревнований",quick.expected,randomUUID(),normalDay)).queued,true);
  const quickRestore=await batch(db,"restore",null,null,null,normalDay);
  assert.equal((await batch(db,"restore",null,quickRestore.expected,randomUUID(),normalDay)).queued,false);
  await db.exec("reset role");
  const quickQueue=await queue(db);
  assert.equal(byBatch(quickQueue).filter(row=>row.state==="superseded").length,
    byBatch(beforeQueue).filter(row=>row.state==="superseded").length+1);

  await db.exec("update ffto_training_private.max_dispatch_control set active_since=null");
  await db.exec("set role authenticated");
  const paused=await batch(db,"cancel","Турнир",null,null,normalDay);
  assert.equal((await batch(db,"cancel","Турнир",paused.expected,randomUUID(),normalDay)).queued,false);
  await db.exec("reset role");
  assert.deepEqual(await queue(db),quickQueue);

  const mixedDay = "2035-01-09";
  await db.exec("set role authenticated");
  await individual(db,"morning-1",mixedDay,"cancelled",0,null,null,"Зал занят");
  const mixed=await batch(db,"cancel","Турнир",null,null,mixedDay);
  assert.match(mixed.message,/09:00–10:30/);
  assert.doesNotMatch(mixed.message,/Все тренировки отменены|08:00/);
});

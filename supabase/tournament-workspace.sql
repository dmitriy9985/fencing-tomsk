-- T3 additive after A2, isolated admin workspace; no public projection/legacy backfill.
begin;
create table if not exists public.competition_event_news(
 event_id bigint not null references public.competition_events(id) on delete restrict,
 news_id bigint not null references public.news(id) on delete restrict,
 primary key(event_id,news_id)
);
create index if not exists t3_event_news_news_idx on public.competition_event_news(news_id,event_id);
alter table public.competition_event_news enable row level security;
revoke all on public.competition_event_news from public,anon,authenticated;
grant select,insert,delete on public.competition_event_news to authenticated;
drop policy if exists "T3 admins manage tournament news" on public.competition_event_news;
create policy "T3 admins manage tournament news" on public.competition_event_news
for all to authenticated using(exists(select 1 from public.admin_users where user_id=(select auth.uid())))
with check(exists(select 1 from public.admin_users where user_id=(select auth.uid())));

-- Link changes invalidate the exact parent revisions, including use by other editors.
create or replace function public.t3_link_revision() returns trigger language plpgsql security invoker set search_path='' as $$
declare old_event bigint;new_event bigint;news_target bigint;
begin
 if tg_op<>'INSERT' then old_event:=old.event_id;end if;
 if tg_op<>'DELETE' then new_event:=new.event_id;end if;
 if tg_table_name='gallery_albums' and tg_op='UPDATE' and old_event is not distinct from new_event then return new;end if;
 update public.competition_events set updated_at=clock_timestamp() where id in(old_event,new_event);
 if tg_table_name='competition_event_news' then
  if tg_op='DELETE' then news_target:=old.news_id;else news_target:=new.news_id;end if;
  update public.news set updated_at=clock_timestamp() where id=news_target;
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end;
$$;
drop trigger if exists t3_news_link_revision on public.competition_event_news;
create trigger t3_news_link_revision after insert or delete on public.competition_event_news for each row execute function public.t3_link_revision();
drop trigger if exists t3_partner_link_revision on public.competition_event_partners;
create trigger t3_partner_link_revision after insert or delete on public.competition_event_partners for each row execute function public.t3_link_revision();
drop trigger if exists t3_album_link_revision on public.gallery_albums;
create trigger t3_album_link_revision after insert or update of event_id or delete on public.gallery_albums for each row execute function public.t3_link_revision();

-- Exact one-link mutation. No replace-all partner assignment, no result_scope bypass.
create or replace function public.admin_event_material_link(p_event bigint,p_event_expected timestamptz,p_kind text,p_material bigint,p_material_expected timestamptz,p_attach boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare e_rev timestamptz; m_rev timestamptz; current_event bigint; changed boolean:=false; affected integer;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_event is null or p_event_expected is null or p_material is null or p_material_expected is null or p_attach is null
  or p_kind not in ('news','partner','album') then raise exception 'Invalid tournament link' using errcode='22023';end if;
 select updated_at into e_rev from public.competition_events where id=p_event for update;
 if not found or e_rev is distinct from p_event_expected then raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 if p_kind='news' then select updated_at into m_rev from public.news where id=p_material for update;
 elsif p_kind='partner' then select updated_at into m_rev from public.competition_partners where id=p_material for update;
 else select updated_at,event_id into m_rev,current_event from public.gallery_albums where id=p_material for update;
 end if;
 if not found or m_rev is distinct from p_material_expected then raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 if p_kind='news' then
  if p_attach then insert into public.competition_event_news(event_id,news_id) values(p_event,p_material) on conflict do nothing;
  else delete from public.competition_event_news where event_id=p_event and news_id=p_material;end if;
  get diagnostics affected=row_count;changed:=affected>0;
  select updated_at into m_rev from public.news where id=p_material;
 elsif p_kind='partner' then
  if p_attach then insert into public.competition_event_partners(event_id,partner_id) values(p_event,p_material) on conflict do nothing;
  else delete from public.competition_event_partners where event_id=p_event and partner_id=p_material;end if;
  get diagnostics affected=row_count;changed:=affected>0;
  select updated_at into m_rev from public.competition_partners where id=p_material;
 else
  if current_event is not null and current_event<>p_event then raise exception 'ALBUM_LINKED_ELSEWHERE' using errcode='PT409';end if;
  if p_attach and current_event is null then update public.gallery_albums set event_id=p_event where id=p_material;changed:=true;
  elsif not p_attach and current_event=p_event then update public.gallery_albums set event_id=null where id=p_material;changed:=true;end if;
  select updated_at into m_rev from public.gallery_albums where id=p_material;
 end if;
 select updated_at into e_rev from public.competition_events where id=p_event;
 return jsonb_build_object('id',p_material,'updated_at',m_rev,'event_id',p_event,'event_updated_at',e_rev,'changed',changed);
end;
$$;
revoke all on function public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.admin_event_material_link(bigint,timestamptz,text,bigint,timestamptz,boolean) to authenticated;

-- Group-only schedule times can have their own verified IANA zone without inventing
-- a general start time. Preserve old unknown-zone schedules; reject new/changed
-- time-bearing schedules without a zone, and never rewrite legacy rows.
alter table public.competition_events drop constraint if exists competition_events_times_zone;
alter table public.competition_events add constraint competition_events_times_zone check(
 (time_zone is null or (length(trim(time_zone))>0 and
    (start_time is not null or meeting_time is not null or jsonb_path_exists(schedule,'$[*] ? (@.meeting_time != null || @.start_time != null)'))))
 and (start_time is null and meeting_time is null or time_zone is not null)
);
create or replace function public.t3_schedule_zone_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.schedule is not distinct from old.schedule and new.start_time is not distinct from old.start_time
   and new.meeting_time is not distinct from old.meeting_time and new.time_zone is not distinct from old.time_zone then return new;end if;
 end if;
 if jsonb_path_exists(new.schedule,'$[*] ? (@.meeting_time != null || @.start_time != null)') and new.time_zone is null
 then raise exception 'Укажите часовой пояс программы' using errcode='23514';end if;
 return new;
end;
$$;
drop trigger if exists t3_schedule_zone_guard on public.competition_events;
create trigger t3_schedule_zone_guard before insert or update of schedule,start_time,meeting_time,time_zone on public.competition_events for each row execute function public.t3_schedule_zone_guard();

-- Same A2 wrapper and receipt contract, extended only by event_link and optional news creation context.
-- T7 independently extends admin_revision_write; delegation to that function is unchanged.
create or replace function public.save_admin_operation(p_request_id uuid,p_started_at timestamptz,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actor_id uuid := (select auth.uid()); h text; prior ffto_admin_internal.admin_operation_receipts%rowtype; r jsonb; ids bigint[]; result_id bigint;
begin
 if actor_id is null or not exists(select 1 from public.admin_users where user_id=actor_id) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_request_id is null or p_started_at is null or p_started_at < clock_timestamp()-interval '7 days'
  or p_started_at > clock_timestamp()+interval '5 minutes' or jsonb_typeof(p_payload) is distinct from 'object'
  or p_operation not in ('revision','news','partner','gallery_cover','result','event_link') then
   raise exception 'Invalid or expired operation; review before creating a new request' using errcode='22023';
 end if;
 h:=encode(sha256(convert_to(jsonb_build_object('operation',p_operation,'started',p_started_at,'payload',p_payload)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(actor_id::text||':'||p_request_id::text,0));
 select * into prior from ffto_admin_internal.admin_operation_receipts where actor=actor_id and request_id=p_request_id;
 if found then
   if prior.digest<>h then raise exception 'OPERATION_PAYLOAD_CHANGED' using errcode='PT409'; end if;
   return prior.result;
 end if;
 delete from ffto_admin_internal.admin_operation_receipts where actor=actor_id and created_at < clock_timestamp()-interval '8 days';
 if p_operation='revision' then
  r:=public.admin_revision_write(p_payload->>'table',(p_payload->>'id')::bigint,
    (p_payload->>'expected')::timestamptz,p_payload->'fields',coalesce((p_payload->>'delete')::boolean,false));
 elsif p_operation='gallery_cover' then
  r:=public.admin_gallery_cover((p_payload->>'album')::bigint,(p_payload->>'target')::bigint,p_payload->'expected');
 elsif p_operation='result' then
  -- Delegate all organizer, archive visibility and optimistic-lock checks to T1's
  -- guarded six-argument RPC. Never invoke the unchecked internal writer.
  if exists(select 1 from jsonb_object_keys(p_payload) k where k not in
      ('p_id','p_expected_updated_at','p_result','p_entries','p_removed_ids','p_scope_confirmation'))
     or jsonb_typeof(p_payload->'p_result') is distinct from 'object'
     or jsonb_typeof(p_payload->'p_entries') is distinct from 'array'
     or jsonb_typeof(p_payload->'p_removed_ids') is distinct from 'array'
     or (p_payload->>'p_id' is not null and p_payload->>'p_expected_updated_at' is null) then
    raise exception 'Invalid guarded result payload' using errcode='22023';
  end if;
  select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(p_payload->'p_removed_ids');
  result_id:=public.save_competition_result((p_payload->>'p_id')::bigint,(p_payload->>'p_expected_updated_at')::timestamptz,
     p_payload->'p_result',p_payload->'p_entries',ids,p_payload->>'p_scope_confirmation');
  r:=jsonb_build_object('id',result_id,'updated_at',(select updated_at from public.competition_results where id=result_id));
 elsif p_operation='event_link' then
  if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('event_id','event_expected','kind','material_id','material_expected','attach')) then raise exception 'Invalid link payload' using errcode='22023'; end if;
  r:=public.admin_event_material_link((p_payload->>'event_id')::bigint,(p_payload->>'event_expected')::timestamptz,p_payload->>'kind',(p_payload->>'material_id')::bigint,(p_payload->>'material_expected')::timestamptz,(p_payload->>'attach')::boolean);
 elsif p_operation='partner' then
  r:=public.admin_partner_write((p_payload->>'id')::bigint,(p_payload->>'expected')::timestamptz,p_payload->'fields');
 else
  -- Optional tournament context applies only to a new article. The event lock
  -- precedes article creation; any conflict rolls back the article and receipt.
  if p_payload->>'p_event_id' is not null then
   if p_payload->>'p_id' is not null or p_payload->>'p_event_expected' is null then raise exception 'Invalid news tournament context' using errcode='22023'; end if;
   perform 1 from public.competition_events where id=(p_payload->>'p_event_id')::bigint and updated_at=(p_payload->>'p_event_expected')::timestamptz for update;
   if not found then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
  end if;
  select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(p_payload->'p_removed_ids');
  r:=public.save_news_article((p_payload->>'p_id')::bigint,(p_payload->>'p_expected_updated_at')::timestamptz,
    p_payload->'p_news',p_payload->'p_blocks',p_payload->'p_photos',ids,p_payload->>'p_cover_fit');
  if p_payload->>'p_event_id' is not null then
   perform public.admin_event_material_link((p_payload->>'p_event_id')::bigint,(p_payload->>'p_event_expected')::timestamptz,'news',(r->>'id')::bigint,(select updated_at from public.news where id=(r->>'id')::bigint),true);
   r:=r||jsonb_build_object('event_id',(p_payload->>'p_event_id')::bigint);
  end if;
  r:=jsonb_set(r,'{updated_at}',to_jsonb((select updated_at from public.news where id=(r->>'id')::bigint)))||jsonb_build_object('retired_bucket','news-images');
 end if;
 if r->>'retired_bucket' is not null then
  insert into ffto_admin_internal.admin_retired_assets(bucket,path) select r->>'retired_bucket',value from jsonb_array_elements_text(coalesce(r->'retired_paths','[]'::jsonb)) where value is not null and btrim(value)<>'' on conflict do nothing;
 end if;
 insert into ffto_admin_internal.admin_operation_receipts(actor,request_id,digest,result) values(actor_id,p_request_id,h,r);
 return r;
end;
$$;
revoke all on function public.save_admin_operation(uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_operation(uuid,timestamptz,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;

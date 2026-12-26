-- Final acceptance, after news-protocol-acknowledgements.sql. No backfill or public projection change.
begin;
set local lock_timeout='3s';
create table public.competition_event_material_requirements(
 event_id bigint primary key references public.competition_events(id) on delete cascade,
 news_optional boolean not null default false,
 album_optional boolean not null default false,
 updated_at timestamptz not null default clock_timestamp()
);
alter table public.competition_event_material_requirements enable row level security;
revoke all on public.competition_event_material_requirements from public,anon,authenticated;
grant select on public.competition_event_material_requirements to authenticated;
create policy "Admins view event material requirements" on public.competition_event_material_requirements for select to authenticated using(exists(select 1 from public.admin_users where user_id=(select auth.uid())));
-- CAS on both existing tournament and private preference. One flag only; no event/public media mutation.
create function ffto_admin_internal.update_event_material_requirement(p_event bigint,p_event_expected timestamptz,p_kind text,p_optional boolean,p_expected timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=(select auth.uid());e_rev timestamptz;m public.competition_event_material_requirements%rowtype;
begin
 if a is null or not exists(select 1 from public.admin_users where user_id=a) then raise insufficient_privilege using message='Administrator access required';end if;
 if p_event is null or p_event_expected is null or p_kind is null or p_kind not in ('news','album') or p_optional is null then raise invalid_parameter_value using message='Invalid material requirement';end if;
 select updated_at into e_rev from public.competition_events where id=p_event for update;
 if not found or e_rev is distinct from p_event_expected then raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 select * into m from public.competition_event_material_requirements where event_id=p_event for update;
 if m.updated_at is distinct from p_expected then raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 if m.event_id is null then
  insert into public.competition_event_material_requirements(event_id,news_optional,album_optional) values(p_event,p_kind='news' and p_optional,p_kind='album' and p_optional) returning * into m;
 elsif p_kind='news' and m.news_optional is distinct from p_optional then
  update public.competition_event_material_requirements set news_optional=p_optional,updated_at=clock_timestamp() where event_id=p_event returning * into m;
 elsif p_kind='album' and m.album_optional is distinct from p_optional then
  update public.competition_event_material_requirements set album_optional=p_optional,updated_at=clock_timestamp() where event_id=p_event returning * into m;
 end if;
 return to_jsonb(m)||jsonb_build_object('id',p_event);
end $$;
revoke all on function ffto_admin_internal.update_event_material_requirement(bigint,timestamptz,text,boolean,timestamptz) from public,anon,authenticated;
grant execute on function ffto_admin_internal.update_event_material_requirement(bigint,timestamptz,text,boolean,timestamptz) to authenticated;
-- Exact T8 receipt wrapper with one added branch; preserve all earlier guarded APIs.
create or replace function public.save_admin_operation(p_request_id uuid,p_started_at timestamptz,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actor_id uuid := (select auth.uid()); h text; prior ffto_admin_internal.admin_operation_receipts%rowtype; r jsonb; ids bigint[]; result_id bigint;
begin
 if actor_id is null or not exists(select 1 from public.admin_users where user_id=actor_id) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_request_id is null or p_started_at is null or p_started_at < clock_timestamp()-interval '7 days'
  or p_started_at > clock_timestamp()+interval '5 minutes' or jsonb_typeof(p_payload) is distinct from 'object'
  or p_operation not in ('revision','news','partner','gallery_cover','result','event_link','protocol_revision','event_requirement') then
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
 elsif p_operation='protocol_revision' then
  r:=ffto_admin_internal.confirm_protocol_revision(p_payload);
 elsif p_operation='event_requirement' then
  if exists(select 1 from jsonb_object_keys(p_payload) k where k not in ('event_id','event_expected','kind','optional','expected')) or jsonb_typeof(p_payload->'optional') is distinct from 'boolean' or not (p_payload?'expected') then raise exception 'Invalid material requirement payload' using errcode='22023';end if;
  r:=ffto_admin_internal.update_event_material_requirement((p_payload->>'event_id')::bigint,(p_payload->>'event_expected')::timestamptz,p_payload->>'kind',(p_payload->>'optional')::boolean,(p_payload->>'expected')::timestamptz);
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
  if p_payload?'p_protocol_acks' then perform ffto_admin_internal.news_protocol_ack_apply((r->>'id')::bigint,p_payload->'p_protocol_acks');end if;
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

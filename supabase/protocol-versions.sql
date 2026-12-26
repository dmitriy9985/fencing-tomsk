-- A4 after A1 -> A2 -> T3. No raw source bytes, no rewrite of existing results.
begin;
create table public.competition_result_protocol_versions(
 id bigint generated always as identity primary key,
 result_id bigint not null references public.competition_results(id) on delete restrict,
 version_no integer not null check(version_no>0),
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
 source_format text not null check(source_format in ('csv','xlsx','pdf')),
 source_name text check(source_name is null), -- retained contract; names may contain private information
 confirmed_at timestamptz not null default clock_timestamp(),
 confirmed_by uuid not null,
 base_updated_at timestamptz not null,
 result_updated_at timestamptz not null,
 before_rows jsonb not null check(jsonb_typeof(before_rows)='array'),
 after_rows jsonb not null check(jsonb_typeof(after_rows)='array'),
 provenance jsonb not null check(jsonb_typeof(provenance)='array'),
 unique(result_id,version_no), unique(result_id,source_sha256)
);
alter table public.competition_result_protocol_versions enable row level security;
revoke all on public.competition_result_protocol_versions from public,anon,authenticated;
grant select on public.competition_result_protocol_versions to authenticated;
create policy "T4 administrators read protocol revisions" on public.competition_result_protocol_versions
 for select to authenticated using(exists(select 1 from public.admin_users where user_id=(select auth.uid())));
-- A historical protocol cannot disappear through a cascade. Unpublish instead.
-- Only this narrowly scoped internal function inserts immutable revision rows.
create function ffto_admin_internal.confirm_protocol_revision(p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=(select auth.uid()); rid bigint; base timestamptz; old public.competition_results%rowtype;
 prior public.competition_result_protocol_versions%rowtype; h text; fmt text; before_all jsonb; after_all jsonb;
 before_delta jsonb; after_delta jsonb; edited jsonb; prov jsonb; v integer; vid bigint; rev timestamptz;
begin
 if a is null or not exists(select 1 from public.admin_users where user_id=a) then raise exception 'Administrator access required' using errcode='42501'; end if;
 if jsonb_typeof(p) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p) k where k not in ('p_id','p_expected_updated_at','p_result','p_entries','p_removed_ids','p_scope_confirmation','source_sha256','source_format','provenance'))
 or jsonb_typeof(p->'p_result') is distinct from 'object' or jsonb_typeof(p->'p_entries') is distinct from 'array'
 or coalesce(p->'p_removed_ids','null'::jsonb)<>'[]'::jsonb or jsonb_typeof(p->'provenance') is distinct from 'array'
 or jsonb_array_length(p->'p_entries')>1000 or jsonb_array_length(p->'provenance')>1000 then raise exception 'Invalid correction payload' using errcode='22023';end if;
 rid:=(p->>'p_id')::bigint;base:=(p->>'p_expected_updated_at')::timestamptz;h:=p->>'source_sha256';fmt:=p->>'source_format';prov:=p->'provenance';
 if rid is null or base is null or h is null or h!~'^[a-f0-9]{64}$' or fmt is null or fmt not in ('csv','xlsx','pdf') then raise exception 'Invalid protocol source' using errcode='22023';end if;
 if exists(select 1 from jsonb_array_elements(prov) q where jsonb_typeof(q)<>'object'
 or exists(select 1 from jsonb_object_keys(q) k where k not in ('row','page','decision','entry_id','manual'))
 or coalesce(q->>'decision','') not in ('changed','new') or coalesce(q->>'row','')!~'^[1-9][0-9]{0,5}$'
 or (q->>'page' is not null and q->>'page'!~'^[1-9][0-9]{0,5}$')
 or (q->>'decision'='changed' and coalesce(q->>'entry_id','')!~'^[1-9][0-9]*$')
 or (q->>'decision'='new' and q->>'entry_id' is not null) or jsonb_typeof(q->'manual') is distinct from 'boolean')
 then raise exception 'Invalid protocol provenance' using errcode='22023';end if;
 select * into old from public.competition_results where id=rid for update;
 if not found then raise exception 'RESULT_CHANGED' using errcode='PT409';end if;
 select * into prior from public.competition_result_protocol_versions where result_id=rid and source_sha256=h;
 if found then return jsonb_build_object('id',rid,'updated_at',old.updated_at,'protocol_version_id',prior.id,'version_no',prior.version_no,'duplicate_source',true);end if;
 if old.updated_at is distinct from base then raise exception 'RESULT_CHANGED' using errcode='PT409';end if;
 -- Every existing row must survive. Corrected files cannot remove absentees.
 if exists(select 1 from public.competition_result_entries e where e.competition_result_id=rid and not exists(select 1 from jsonb_array_elements(p->'p_entries') q where (q->>'id')::bigint=e.id)) then raise exception 'Protocol correction cannot remove rows' using errcode='22023';end if;
 select coalesce(jsonb_agg(to_jsonb(e)-'created_at'-'updated_at'-'competition_result_id'-'sort_order' order by id),'[]'::jsonb) into before_all from public.competition_result_entries e where e.competition_result_id=rid;
 -- The T1 guarded function remains the sole writer; same scope/archive check.
 perform public.save_competition_result(rid,base,p->'p_result',p->'p_entries','{}'::bigint[],p->>'p_scope_confirmation');
 select coalesce(jsonb_agg(to_jsonb(e)-'created_at'-'updated_at'-'competition_result_id'-'sort_order' order by id),'[]'::jsonb) into after_all from public.competition_result_entries e where e.competition_result_id=rid;
 select coalesce(jsonb_agg(q),'[]'::jsonb) into before_delta from jsonb_array_elements(before_all) q where not after_all @> jsonb_build_array(q);
 select coalesce(jsonb_agg(q),'[]'::jsonb) into after_delta from jsonb_array_elements(after_all) q where not before_all @> jsonb_build_array(q);
 -- Only rows actually changed or added are retained. Validate each changed ID
 -- and number of new rows against reviewed provenance.
 if (select count(*) from jsonb_array_elements(before_delta) q)<>(select count(*) from jsonb_array_elements(prov) q where q->>'decision'='changed')
 or exists(select 1 from jsonb_array_elements(before_delta) q where not exists(select 1 from jsonb_array_elements(prov) pp where pp->>'decision'='changed' and pp->>'entry_id'=q->>'id'))
 or jsonb_array_length(after_delta)-jsonb_array_length(before_delta)<>(select count(*) from jsonb_array_elements(prov) q where q->>'decision'='new')
 then raise exception 'Protocol changes differ from reviewed comparison' using errcode='22023';end if;
 -- Existing A1 guarded writer enforces unique participant identity tuples.
 if jsonb_array_length(after_delta)=0 then raise exception 'No protocol row changes' using errcode='22023';end if;
 select updated_at into rev from public.competition_results where id=rid;
 select coalesce(max(version_no),0)+1 into v from public.competition_result_protocol_versions where result_id=rid;
 insert into public.competition_result_protocol_versions(result_id,version_no,source_sha256,source_format,confirmed_by,base_updated_at,result_updated_at,before_rows,after_rows,provenance)
 values(rid,v,h,fmt,a,base,rev,before_delta,after_delta,prov) returning id into vid;
 return jsonb_build_object('id',rid,'updated_at',rev,'protocol_version_id',vid,'version_no',v);
end;$$;
revoke all on function ffto_admin_internal.confirm_protocol_revision(jsonb) from public,anon,authenticated;
grant execute on function ffto_admin_internal.confirm_protocol_revision(jsonb) to authenticated;
create or replace function public.save_admin_operation(p_request_id uuid,p_started_at timestamptz,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actor_id uuid := (select auth.uid()); h text; prior ffto_admin_internal.admin_operation_receipts%rowtype; r jsonb; ids bigint[]; result_id bigint;
begin
 if actor_id is null or not exists(select 1 from public.admin_users where user_id=actor_id) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_request_id is null or p_started_at is null or p_started_at < clock_timestamp()-interval '7 days'
  or p_started_at > clock_timestamp()+interval '5 minutes' or jsonb_typeof(p_payload) is distinct from 'object'
  or p_operation not in ('revision','news','partner','gallery_cover','result','event_link','protocol_revision') then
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

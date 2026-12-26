-- A6 after A4 protocol-versions.sql and T3 event news links. No public schema of news changed.
begin;
set local lock_timeout='3s';
create table ffto_admin_internal.news_protocol_acknowledgements(
 news_id bigint not null references public.news(id) on delete cascade,
 result_id bigint not null references public.competition_results(id) on delete restrict,
 version_id bigint not null references public.competition_result_protocol_versions(id) on delete restrict,
 result_updated_at timestamptz not null,article_updated_at timestamptz not null,
 kind text not null check(kind in ('inserted','reviewed')),
 entry_ids bigint[] not null default '{}',acked_by uuid not null,acked_at timestamptz not null default clock_timestamp(),
 primary key(news_id,result_id)
);
alter table ffto_admin_internal.news_protocol_acknowledgements enable row level security;
revoke all on ffto_admin_internal.news_protocol_acknowledgements from public,anon,authenticated;
-- Explicit projection identical to current public RLS, not the administrator's broader SELECT.
create function ffto_admin_internal.news_protocol_public_rows(p_result bigint) returns table(id bigint,place smallint,participant_name text,participant_city text,weapon text,age_category text,competition_format text,team_members text[],sort_order integer)
language sql stable security definer set search_path='' as $$
 select e.id,e.place,e.participant_name,e.participant_city,e.weapon,e.age_category,e.competition_format,e.team_members,e.sort_order
 from public.competition_result_entries e join public.competition_results r on r.id=e.competition_result_id
 where r.id=p_result and r.published and (r.result_scope is distinct from 'away' or public.result_is_tomsk_origin(e.participant_city))
$$;
revoke all on function ffto_admin_internal.news_protocol_public_rows(bigint) from public,anon,authenticated;
create function public.news_protocol_options(p_news_id bigint default null,p_event_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a uuid:=(select auth.uid());out jsonb;
begin
 if a is null or not exists(select 1 from public.admin_users where user_id=a) then raise insufficient_privilege using message='Нет доступа к сверке протоколов.';end if;
 if p_news_id is not null and p_event_id is not null then raise invalid_parameter_value using message='Укажите одну связь новости.';end if;
 select coalesce(jsonb_agg(jsonb_build_object('result_id',r.id,'title',r.title,'published',r.published,'related',related.ok,'result_updated_at',r.updated_at,'version_id',v.id,'version_no',v.version_no,'confirmed_at',v.confirmed_at,
 'current',related.ok and r.published and r.updated_at=v.result_updated_at,
 'ack_version_id',ak.version_id,'ack_kind',ak.kind,'ack_current',coalesce(related.ok and r.published and r.updated_at=v.result_updated_at and ak.version_id=v.id and ak.result_updated_at=r.updated_at and ak.article_updated_at=n.updated_at,false),
 'rows',case when related.ok and r.published and r.updated_at=v.result_updated_at then coalesce((select jsonb_agg(to_jsonb(x) order by x.sort_order,x.place,x.id) from ffto_admin_internal.news_protocol_public_rows(r.id) x),'[]'::jsonb) else '[]'::jsonb end) order by r.id),'[]'::jsonb) into out
 from public.competition_results r
 join lateral (select * from public.competition_result_protocol_versions pv where pv.result_id=r.id order by pv.version_no desc limit 1) v on true
 left join ffto_admin_internal.news_protocol_acknowledgements ak on ak.news_id=p_news_id and ak.result_id=r.id
 left join public.news n on n.id=p_news_id
 cross join lateral (select coalesce(r.news_id=p_news_id,false) or coalesce(r.event_id=p_event_id,false) or exists(select 1 from public.competition_event_news l where l.news_id=p_news_id and l.event_id=r.event_id) ok) related
 where related.ok or ak.news_id is not null;
 return out;
end $$;
revoke all on function public.news_protocol_options(bigint,bigint) from public,anon,authenticated;
grant execute on function public.news_protocol_options(bigint,bigint) to authenticated;
create function ffto_admin_internal.news_protocol_ack_apply(p_news bigint,p_acks jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare a uuid:=(select auth.uid());q jsonb;rid bigint;vid bigint;r public.competition_results%rowtype;v public.competition_result_protocol_versions%rowtype;n public.news%rowtype;ids bigint[];table_rows jsonb;expected_block jsonb;
begin
 if a is null or not exists(select 1 from public.admin_users where user_id=a) then raise insufficient_privilege using message='Нет доступа к сверке протоколов.';end if;
 if jsonb_typeof(p_acks) is distinct from 'array' or jsonb_array_length(p_acks)>20 then raise invalid_parameter_value using message='Неверный список подтверждений.';end if;
 if exists(select 1 from jsonb_array_elements(p_acks) item group by item->>'result_id' having count(*)>1) then raise invalid_parameter_value using message='Повтор протокола.';end if;
 select * into n from public.news where id=p_news;
 for q in select value from jsonb_array_elements(p_acks) loop
  if jsonb_typeof(q)<>'object' or exists(select 1 from jsonb_object_keys(q) k where k not in ('result_id','version_id','result_updated_at','kind','entry_ids')) or jsonb_typeof(q->'entry_ids') is distinct from 'array' or jsonb_array_length(q->'entry_ids')>50 or q->>'kind' not in ('inserted','reviewed') then raise invalid_parameter_value using message='Неверное подтверждение.';end if;
  rid:=(q->>'result_id')::bigint;vid:=(q->>'version_id')::bigint;
  select * into r from public.competition_results where id=rid for share;
  select * into v from public.competition_result_protocol_versions where result_id=rid order by version_no desc limit 1;
  if r.id is null or v.id is distinct from vid or not r.published or r.updated_at is distinct from v.result_updated_at or r.updated_at is distinct from (q->>'result_updated_at')::timestamptz
   or not (coalesce(r.news_id=p_news,false) or exists(select 1 from public.competition_event_news l where l.news_id=p_news and l.event_id=r.event_id)) then raise exception 'Связь или подтверждённая версия протокола изменилась; обновите сверку.' using errcode='PT409';end if;
  select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(q->'entry_ids');
  if cardinality(ids)<>(select count(distinct x) from unnest(ids) x) then raise invalid_parameter_value using message='Повтор строк протокола.';end if;
  if q->>'kind'='inserted' then
   if cardinality(ids)=0 then raise invalid_parameter_value using message='Не выбраны строки.';end if;
   select coalesce(jsonb_agg(jsonb_build_array(x.place::text,x.participant_name||case when x.competition_format='team' and cardinality(x.team_members)>0 then E'\n**Состав команды:** '||array_to_string(x.team_members,', ') else '' end,coalesce(x.participant_city,''),concat_ws(' · ',nullif(x.weapon,''),nullif(x.age_category,''))) order by x.sort_order,x.place,x.id),'[]'::jsonb) into table_rows from ffto_admin_internal.news_protocol_public_rows(rid) x where x.id=any(ids);
   if jsonb_array_length(table_rows)<>cardinality(ids) then raise invalid_parameter_value using message='Выбрана непубличная или отсутствующая строка.';end if;
   expected_block:=jsonb_build_object('type','table','caption',left(btrim(r.title),130)||' · версия '||v.version_no,'headers',jsonb_build_array('Место','Участник / команда','Город / регион','Зачёт'),'rows',table_rows);
   if not exists(select 1 from jsonb_array_elements(coalesce(n.content_blocks->'blocks','[]'::jsonb)) b where b=expected_block) then raise invalid_parameter_value using message='Вставленная таблица изменилась. Сверьте её вручную или вставьте заново.';end if;
  elsif cardinality(ids)<>0 then raise invalid_parameter_value using message='Ручная сверка не содержит списка строк.';end if;
  insert into ffto_admin_internal.news_protocol_acknowledgements(news_id,result_id,version_id,result_updated_at,article_updated_at,kind,entry_ids,acked_by) values(p_news,rid,vid,r.updated_at,n.updated_at,q->>'kind',ids,a)
  on conflict(news_id,result_id) do update set version_id=excluded.version_id,result_updated_at=excluded.result_updated_at,article_updated_at=excluded.article_updated_at,kind=excluded.kind,entry_ids=excluded.entry_ids,acked_by=excluded.acked_by,acked_at=clock_timestamp();
 end loop;
end $$;
revoke all on function ffto_admin_internal.news_protocol_ack_apply(bigint,jsonb) from public,anon,authenticated;
grant execute on function ffto_admin_internal.news_protocol_ack_apply(bigint,jsonb) to authenticated;

-- T4 exact receipt contract, one added hook in news branch after T3 linking.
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

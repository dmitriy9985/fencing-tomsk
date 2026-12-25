-- T1/A1, LOCAL ONLY until explicitly approved. Apply after results-away-region.sql.
begin;
alter table public.competition_events add column result_scope text check(result_scope in ('ffto','away'));
-- Existing confirmed sibling types are evidence, not the venue. Do not edit any protocol.
-- Keep existing event revisions during metadata-only backfill; the DDL lock prevents concurrent writes.
alter table public.competition_events disable trigger set_competition_events_updated_at;
update public.competition_events e set result_scope=s.scope
from (select event_id,min(result_scope) scope from public.competition_results
 where event_id is not null and result_scope is not null group by event_id having count(distinct result_scope)=1) s
where e.id=s.event_id and e.result_scope is null;
alter table public.competition_events enable trigger set_competition_events_updated_at;

-- Preserve existing calendar admin access, but protect new scope from client writes.
create function public.guard_event_result_scope() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('anon','authenticated') and
   ((tg_op='INSERT' and new.result_scope is not null) or
    (tg_op='UPDATE' and new.result_scope is distinct from old.result_scope)) then
  raise exception 'Тип соревнования подтверждается через протокол' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_event_result_scope before insert or update on public.competition_events
for each row execute function public.guard_event_result_scope();

-- All structured edits must use the guarded atomic RPC. Existing quick publication
-- stays allowed through its single column, protected by check_result_scope.
revoke insert,update on public.competition_results from authenticated;
grant update(published) on public.competition_results to authenticated;
-- Unclassified historical visibility changes require the reviewed transaction, even
-- when the requested action is merely unpublishing rather than classification.
create function public.guard_legacy_result_publication() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('anon','authenticated') and old.result_scope is null and new.published is distinct from old.published then
  raise exception 'Изменение публикации архива требует подтверждённого предпросмотра' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_legacy_result_publication before update of published on public.competition_results
for each row execute function public.guard_legacy_result_publication();
revoke insert,update,delete on public.competition_result_entries from authenticated;
alter function public.save_competition_result(bigint,timestamptz,jsonb,jsonb,bigint[]) rename to save_competition_result_unchecked;
revoke all on function public.save_competition_result_unchecked(bigint,timestamptz,jsonb,jsonb,bigint[]) from public,anon,authenticated;

create function public.preview_competition_result_scope(p_id bigint,p_result jsonb,p_entries jsonb,p_removed_ids bigint[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 parent public.competition_results%rowtype;
 previous public.competition_results%rowtype;
 event_type text; sibling_type text; sibling_types integer;
 effective text; source text; conflict text;
 row_preview jsonb; archive_preview jsonb; snapshot jsonb;
 total integer; public_count integer; needs_confirmation boolean;
begin
 if not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries)>1000 then
  raise exception 'Допускается до 1000 строк в протоколе' using errcode='22023';
 end if;
 select * into parent from pg_catalog.jsonb_populate_record(null::public.competition_results,p_result);
 select * into previous from public.competition_results where id=p_id;
 if p_id is not null and previous.id is null then raise exception 'RESULT_CHANGED' using errcode='PT409'; end if;
 if parent.event_id is not null then
  select result_scope into event_type from public.competition_events where id=parent.event_id;
  if not found then conflict:='Событие календаря не найдено'; end if;
  select min(result_scope),count(distinct result_scope) into sibling_type,sibling_types
  from public.competition_results where event_id=parent.event_id and id is distinct from p_id;
  if sibling_types>1 or (event_type is not null and sibling_type is not null and event_type<>sibling_type) then
   conflict:='Связанные протоколы имеют конфликтующие типы';
  end if;
  event_type:=coalesce(event_type,sibling_type);
 end if;
 effective:=coalesce(event_type,parent.result_scope);
 source:=case when event_type is not null then 'event' when parent.result_scope is not null then 'manual' else 'archive' end;
 if event_type is not null and parent.result_scope is not null and parent.result_scope<>event_type then
  conflict:='Тип не совпадает с подтверждённым типом события';
 end if;
 if effective is not null and effective not in ('ffto','away') then conflict:='Недопустимый тип соревнования'; end if;
 if effective is null and (p_id is null or previous.result_scope is not null or (parent.published and not previous.published)) then
  conflict:='Укажите организатора соревнований';
 end if;
 if effective='away' and (btrim(coalesce(parent.result_text,''))<>'' or btrim(coalesce(parent.other_participants,''))<>'') then
  conflict:='Для выезда перенесите свободный текст в структурированные строки';
 end if;
 -- IDs that are outside the edited result cannot be previewed or mutated; omitted rows remain saved.
 if exists(select 1 from jsonb_array_elements(p_entries) x where x->>'id' is not null and not exists(
   select 1 from public.competition_result_entries e where e.id=(x->>'id')::bigint and e.competition_result_id=p_id))
  or exists(select 1 from unnest(coalesce(p_removed_ids,'{}')) i where not exists(
   select 1 from public.competition_result_entries e where e.id=i and e.competition_result_id=p_id)) then
  conflict:='Строки протокола изменились';
 end if;
 with proposed as (
  select ordinality-1 as idx,(value->>'id')::bigint id,value->>'participant_city' origin
  from jsonb_array_elements(p_entries) with ordinality
  where (value->>'id') is null or not ((value->>'id')::bigint=any(coalesce(p_removed_ids,'{}')))
  union all
  select null,e.id,e.participant_city from public.competition_result_entries e
   where e.competition_result_id=p_id and not(e.id=any(coalesce(p_removed_ids,'{}')))
   and not exists(select 1 from jsonb_array_elements(p_entries) x where (x->>'id')::bigint=e.id)
 ), decisions as (
  select idx,id,coalesce(parent.published,false) and (effective is not null or p_id is not null) and (effective is distinct from 'away' or public.result_is_tomsk_origin(origin)) as visible,
  case when not coalesce(parent.published,false) then 'draft'
   when effective is null and p_id is null then 'scope_unconfirmed' when effective is null then 'archive_preserved' when effective='ffto' then 'all_participants'
   when public.result_is_tomsk_origin(origin) then 'confirmed_tomsk'
   when nullif(btrim(origin),'') is null then 'unknown_origin'
   when position('/' in origin)>0 then 'mixed_origin' else 'other_region' end as reason from proposed
 ) select coalesce(jsonb_agg(jsonb_build_object('index',idx,'id',id,'public',visible,'reason',reason) order by idx nulls last,id),'[]'), count(*),count(*) filter(where visible)
 into row_preview,total,public_count from decisions;
 -- Every sibling which will be classified is shown, including drafts, even if no rows hide.
 with affected as (
  select r.* from public.competition_results r where
   (effective is not null and ((r.id=p_id and r.result_scope is distinct from effective) or
    (r.id is distinct from p_id and r.event_id=parent.event_id and r.result_scope is null))) or
   (r.id=p_id and r.result_scope is null and (r.published is distinct from coalesce(parent.published,false)
    or (r.published and (cardinality(coalesce(p_removed_ids,'{}'))>0
      or r.result_text is distinct from coalesce(parent.result_text,'')
      or r.other_participants is distinct from parent.other_participants))))
 ), counts as (
  select r.id,r.title,r.published,r.result_scope,
   count(e.id) filter(where r.published and (r.result_scope is distinct from 'away' or public.result_is_tomsk_origin(e.participant_city))) before_public,
   case when r.id=p_id then public_count else count(e.id) filter(where r.published and (effective is distinct from 'away' or public.result_is_tomsk_origin(e.participant_city))) end after_public,
   coalesce(jsonb_agg(e.id order by e.id) filter(where r.published and (r.result_scope is distinct from 'away' or public.result_is_tomsk_origin(e.participant_city)) and ((r.id=p_id and (not coalesce(parent.published,false) or e.id=any(coalesce(p_removed_ids,'{}')))) or (effective='away' and not public.result_is_tomsk_origin(e.participant_city)))),'[]') hidden_ids,
   btrim(coalesce(r.result_text,''))<>'' or btrim(coalesce(r.other_participants,''))<>'' has_text
  from affected r left join public.competition_result_entries e on e.competition_result_id=r.id group by r.id,r.title,r.published,r.result_scope,r.result_text,r.other_participants
 ) select coalesce(jsonb_agg(to_jsonb(counts) order by id),'[]'),count(*)>0
 into archive_preview,needs_confirmation from counts;
 if effective='away' and exists(select 1 from jsonb_array_elements(archive_preview) x where (x->>'id')::bigint is distinct from p_id and (x->>'has_text')::boolean) then
  conflict:='Связанный архив содержит свободный текст. Сначала проверьте его отдельно';
 end if;
 -- Full immutable fingerprint of the reviewed payload and current related rows.
 select jsonb_build_object('request',jsonb_build_array(p_id,p_result,p_entries,to_jsonb(p_removed_ids)),
 'event',(select to_jsonb(e) from public.competition_events e where e.id=parent.event_id),
 'results',(select jsonb_agg(to_jsonb(r) order by r.id) from public.competition_results r where r.id=p_id or r.event_id=parent.event_id),
 'entries',(select jsonb_agg(to_jsonb(e) order by e.id) from public.competition_result_entries e join public.competition_results r on r.id=e.competition_result_id where r.id=p_id or r.event_id=parent.event_id)) into snapshot;
 return jsonb_build_object('effective_scope',effective,'source',source,'conflict',conflict,'total',total,'public_count',public_count,'hidden_count',total-public_count,'rows',row_preview,'archive',archive_preview,'requires_confirmation',needs_confirmation,'confirmation_token',md5(snapshot::text));
end $$;
revoke all on function public.preview_competition_result_scope(bigint,jsonb,jsonb,bigint[]) from public,anon,authenticated;
grant execute on function public.preview_competition_result_scope(bigint,jsonb,jsonb,bigint[]) to authenticated;

create function public.save_competition_result(p_id bigint,p_expected_updated_at timestamptz,p_result jsonb,p_entries jsonb,p_removed_ids bigint[],p_scope_confirmation text default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare preview jsonb; v_event_id bigint; previous_event bigint; effective text; result_id bigint;
begin
 if not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then raise exception 'Administrator access required' using errcode='42501'; end if;
 v_event_id:=(p_result->>'event_id')::bigint;
 select r.event_id into previous_event from public.competition_results r where r.id=p_id;
 -- Lock event(s) first, then all related records and entries so preview cannot become stale between check/write.
 perform 1 from public.competition_events e where e.id=v_event_id or e.id=previous_event order by e.id for update;
 perform 1 from public.competition_results r where r.id=p_id or r.event_id=v_event_id or r.event_id=previous_event order by r.id for update;
 perform 1 from public.competition_result_entries e join public.competition_results r on r.id=e.competition_result_id where r.id=p_id or r.event_id=v_event_id or r.event_id=previous_event order by e.id for update of e;
 preview:=public.preview_competition_result_scope(p_id,p_result,p_entries,p_removed_ids);
 if preview->>'conflict' is not null then raise exception '%',preview->>'conflict' using errcode='23514'; end if;
 if (preview->>'requires_confirmation')::boolean and p_scope_confirmation is distinct from preview->>'confirmation_token' then
  raise exception 'Подтвердите актуальное влияние на архивные результаты' using errcode='PT409'; end if;
 effective:=preview->>'effective_scope';
 -- Existing RPC and trigger keep atomic validation, exact IDs, history and RLS semantics.
 result_id:=public.save_competition_result_unchecked(p_id,p_expected_updated_at,jsonb_set(p_result,'{result_scope}',coalesce(to_jsonb(effective),'null'::jsonb)),p_entries,p_removed_ids);
 if effective is not null then update public.competition_events e set result_scope=effective where e.id=v_event_id and e.result_scope is null; end if;
 return result_id;
end $$;
revoke all on function public.save_competition_result(bigint,timestamptz,jsonb,jsonb,bigint[],text) from public,anon,authenticated;
grant execute on function public.save_competition_result(bigint,timestamptz,jsonb,jsonb,bigint[],text) to authenticated;
notify pgrst,'reload schema';
commit;

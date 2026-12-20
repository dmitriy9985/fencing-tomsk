-- Additive migration. Install after results-atomic-save.sql; do not re-run the old RPC afterwards.
begin;

alter table public.competition_results add column if not exists result_scope text
  check (result_scope in ('ffto','away'));
alter table public.competition_result_entries add column if not exists participant_city text
  check (participant_city is null or char_length(btrim(participant_city)) between 1 and 150);

-- Keep the original text if an editor clears/replaces it while classifying a historical protocol.
-- The old text is private. Never embed it in an anonymous query or an offline public page.
create table if not exists public.competition_result_text_history (
  id bigint generated always as identity primary key,
  competition_result_id bigint not null references public.competition_results(id) on delete cascade,
  result_text text, other_participants text, saved_at timestamptz not null default now()
);
create index if not exists competition_result_text_history_result_idx
  on public.competition_result_text_history(competition_result_id, saved_at desc);
alter table public.competition_result_text_history enable row level security;
revoke all on public.competition_result_text_history from public, anon, authenticated;
grant select,insert on public.competition_result_text_history to authenticated;
grant usage on sequence public.competition_result_text_history_id_seq to authenticated;
drop policy if exists results_history_admin on public.competition_result_text_history;
create policy results_history_admin on public.competition_result_text_history to authenticated
  using (exists(select 1 from public.admin_users where user_id=(select auth.uid())))
  with check (exists(select 1 from public.admin_users where user_id=(select auth.uid())));

-- Archive rows intentionally stay NULL: neither venue nor surname proves a participant’s origin.
create or replace function public.result_key(text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(lower(translate(coalesce($1,''),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё',
      'абвгдеежзийклмнопрстуфхцчшщъыьэюяе')), '[[:space:]]+', ' ', 'g'))
$$;
create or replace function public.result_city_key(text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(public.result_key($1), '^(г[.] *|г +|город +)', '')
$$;

create or replace function public.check_result_scope() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.event_id is not null then
    -- Serialise concurrent classification of protocols linked to the same calendar event.
    perform 1 from public.competition_events where id=new.event_id for update;
    if exists (select 1 from public.competition_results r where r.event_id=new.event_id
      and r.id is distinct from new.id and r.result_scope is not null and r.result_scope is distinct from new.result_scope) then
      raise exception 'У протоколов одного события должен быть один тип соревнования' using errcode='23514';
    end if;
  end if;
  if new.result_scope is null and (tg_op='INSERT' or old.result_scope is not null) then
    raise exception 'Укажите организатора соревнований' using errcode='23514';
  end if;
  if tg_op='UPDATE' and new.result_scope is null and (
    (new.published and not old.published) or
    (coalesce(btrim(new.result_text),'')<>'' and new.result_text is distinct from old.result_text) or
    (coalesce(btrim(new.other_participants),'')<>'' and new.other_participants is distinct from old.other_participants)
  ) then
    raise exception 'Укажите тип соревнования до публикации или добавления текста в архивный протокол' using errcode='23514';
  end if;
  if new.result_scope = 'away' and (btrim(coalesce(new.result_text,'')) <> '' or
                                    btrim(coalesce(new.other_participants,'')) <> '') then
    raise exception 'На выезде используйте структурированные строки с городом вместо свободного текста'
      using errcode='23514';
  end if;
  if tg_op='UPDATE' and old.result_scope is null and
     (coalesce(btrim(old.result_text),'')<>'' or coalesce(btrim(old.other_participants),'')<>'') and
     (old.result_text is distinct from new.result_text or old.other_participants is distinct from new.other_participants) then
    insert into public.competition_result_text_history(competition_result_id,result_text,other_participants)
      values(old.id,old.result_text,old.other_participants);
  end if;
  return new;
end;
$$;
drop trigger if exists require_result_scope on public.competition_results;
create trigger require_result_scope before insert or update on public.competition_results
  for each row execute function public.check_result_scope();

-- One event can have several protocols (personal/team or different categories).
-- Classify unclassified siblings in the same transaction. Their own text checks still apply.
create or replace function public.classify_event_protocols() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.competition_results set result_scope=new.result_scope
    where event_id=new.event_id and id<>new.id and result_scope is null;
  return null;
end;
$$;
drop trigger if exists classify_event_protocols on public.competition_results;
create trigger classify_event_protocols after insert or update of event_id, result_scope on public.competition_results
  for each row when (new.event_id is not null and new.result_scope is not null and pg_trigger_depth()=0)
  execute function public.classify_event_protocols();

create or replace function public.check_result_city() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.participant_city := nullif(btrim(new.participant_city), '');
  if new.participant_city is null and (tg_op = 'INSERT' or old.participant_city is not null) then
    raise exception 'Укажите город спортсмена или команды' using errcode='23514';
  end if;
  if (tg_op='INSERT' or new.participant_name is distinct from old.participant_name
      or new.participant_city is distinct from old.participant_city or new.team_members is distinct from old.team_members)
    and exists (select 1 from public.competition_results r where r.id=new.competition_result_id and r.result_scope is null) then
    raise exception 'Укажите тип соревнования до изменения участников архивного протокола' using errcode='23514';
  end if;
  return new;
end;
$$;
drop trigger if exists require_result_city on public.competition_result_entries;
create trigger require_result_city before insert or update on public.competition_result_entries
  for each row execute function public.check_result_city();

drop policy if exists "Visitors can read entries from published results" on public.competition_result_entries;
create policy "Visitors can read entries from published results"
on public.competition_result_entries for select to anon, authenticated using (exists (
  select 1 from public.competition_results r where r.id = competition_result_id and r.published
    and (r.result_scope is distinct from 'away' or public.result_city_key(participant_city) = 'томск')
));

create or replace function public.save_competition_result(
  p_id bigint,
  p_expected_updated_at timestamptz,
  p_result jsonb,
  p_entries jsonb,
  p_removed_ids bigint[]
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  parent public.competition_results%rowtype;
  entry public.competition_result_entries%rowtype;
  data jsonb;
  result_id bigint;
  changed bigint;
  inserted_ids bigint[] := '{}';
  new_entry_id bigint;
begin
  if not exists (
    select 1 from public.admin_users where user_id = (select auth.uid())
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 1000 then
    raise exception 'Допускается до 1000 строк в протоколе' using errcode='22023';
  end if;
  select * into parent from pg_catalog.jsonb_populate_record(null::public.competition_results, p_result);
  if p_id is null then
    insert into public.competition_results (
      competition_date, date_label, title, city, category, event_id, news_id,
      protocol_url, result_text, other_participants, published, result_scope
    ) values (
      parent.competition_date, parent.date_label, parent.title, parent.city, parent.category,
      parent.event_id, parent.news_id, parent.protocol_url, parent.result_text,
      parent.other_participants, parent.published, parent.result_scope
    ) returning id into result_id;
  else
    update public.competition_results set
      competition_date = parent.competition_date, date_label = parent.date_label, title = parent.title,
      city = parent.city, category = parent.category, event_id = parent.event_id, news_id = parent.news_id,
      protocol_url = parent.protocol_url, result_text = parent.result_text,
      other_participants = parent.other_participants, published = parent.published, result_scope = parent.result_scope
    where id = p_id and updated_at = p_expected_updated_at
    returning id into result_id;
    if not found then
      raise exception 'RESULT_CHANGED' using errcode = 'PT409';
    end if;
  end if;

  for data in select value from pg_catalog.jsonb_array_elements(p_entries)
  loop
    select * into entry from pg_catalog.jsonb_populate_record(null::public.competition_result_entries, data);
    if entry.id is null then
      insert into public.competition_result_entries (
        competition_result_id, place, participant_name, weapon, age_category,
        competition_format, team_members, sort_order, participant_city
      ) values (
        result_id, entry.place, entry.participant_name, entry.weapon, entry.age_category,
        entry.competition_format, entry.team_members, entry.sort_order, entry.participant_city
      ) returning id into new_entry_id;
      inserted_ids := array_append(inserted_ids, new_entry_id);
    else
      update public.competition_result_entries set
        place = entry.place, participant_name = entry.participant_name, weapon = entry.weapon,
        age_category = entry.age_category, competition_format = entry.competition_format,
        team_members = entry.team_members, sort_order = entry.sort_order, participant_city = entry.participant_city
      where id = entry.id and competition_result_id = result_id;
      if not found then
        raise exception 'RESULT_CHANGED' using errcode = 'PT409';
      end if;
    end if;
  end loop;

  if cardinality(p_removed_ids) > 0 then
    delete from public.competition_result_entries
    where competition_result_id = result_id and id = any(p_removed_ids);
    get diagnostics changed = row_count;
    if changed <> cardinality(p_removed_ids) then
      raise exception 'RESULT_CHANGED' using errcode = 'PT409';
    end if;
  end if;

  -- Check new identities against the whole saved tournament, not the current editor page.
  if cardinality(inserted_ids) > 0 and exists (
    select 1 from public.competition_result_entries e where e.competition_result_id=result_id
    group by public.result_key(participant_name), public.result_city_key(participant_city),
             public.result_key(weapon), public.result_key(age_category), competition_format
    having count(*) > 1 and bool_or(id = any(inserted_ids))
  ) then
    raise exception 'Повтор участника в той же категории, городе, оружии и формате' using errcode='23505';
  end if;
  return result_id;
end;
$$;

revoke all on function public.save_competition_result(bigint, timestamptz, jsonb, jsonb, bigint[])
  from public, anon, authenticated;
grant execute on function public.save_competition_result(bigint, timestamptz, jsonb, jsonb, bigint[])
  to authenticated;

notify pgrst, 'reload schema';

commit;

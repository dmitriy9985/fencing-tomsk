-- Staged migration: apply only to an isolated copy until the owner approves production.
-- Keep the existing scope, data, permissions, history and write RPC unchanged.
-- Only exact confirmed city Tomsk or Tomsk Oblast qualifies; not mixed origins.
create or replace function public.result_is_tomsk_origin(text) returns boolean
language sql immutable set search_path = '' as $$
  select public.result_city_key($1) = 'томск'
      or public.result_key($1) = 'томская область'
$$;

create or replace function public.check_result_city() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.participant_city := nullif(btrim(new.participant_city), '');
  if new.participant_city is null and (tg_op = 'INSERT' or old.participant_city is not null) then
    raise exception 'Укажите город или регион спортсмена или команды' using errcode='23514';
  end if;
  if (tg_op='INSERT' or new.participant_name is distinct from old.participant_name
      or new.participant_city is distinct from old.participant_city or new.team_members is distinct from old.team_members)
    and exists (select 1 from public.competition_results r where r.id=new.competition_result_id and r.result_scope is null) then
    -- Already published legacy rows may receive a missing verified origin without
    -- classifying the whole protocol or silently losing historical rows/text.
    -- Existing admin-only UPDATE RLS remains the authorization boundary.
    if tg_op='UPDATE' and old.participant_city is null and new.participant_city is not null
      and (to_jsonb(new) - 'participant_city' - 'updated_at') =
          (to_jsonb(old) - 'participant_city' - 'updated_at')
      and exists (select 1 from public.competition_results r where r.id=old.competition_result_id
        and r.published and r.result_scope is null) then
      return new;
    end if;
    raise exception 'Укажите тип соревнования до изменения участников архивного протокола' using errcode='23514';
  end if;
  return new;
end;
$$;

drop policy if exists "Visitors can read entries from published results" on public.competition_result_entries;
create policy "Visitors can read entries from published results"
on public.competition_result_entries for select to anon, authenticated using (exists (
  select 1 from public.competition_results r where r.id = competition_result_id and r.published
    and (r.result_scope is distinct from 'away' or public.result_is_tomsk_origin(participant_city))
));

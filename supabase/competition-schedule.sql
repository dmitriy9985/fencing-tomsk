-- Apply before deploying the calendar editor and public pages. Existing rows get [].
begin;

create or replace function public.valid_competition_schedule(
  schedule jsonb, first_day date, last_day date
) returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  entry jsonb;
  entry_day date;
  key text;
begin
  if jsonb_typeof(schedule) is distinct from 'array' then return false; end if;
  if jsonb_array_length(schedule) > 60 then return false; end if;

  for entry in select value from jsonb_array_elements(schedule) loop
    if jsonb_typeof(entry) <> 'object' then return false; end if;
    if entry - array['date', 'category', 'meeting_time', 'start_time', 'note'] <> '{}'::jsonb
      or jsonb_typeof(entry->'date') is distinct from 'string'
      or entry->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(entry->'category') is distinct from 'string'
      or entry->>'category' !~ '[^[:space:]]'
      or char_length(entry->>'category') > 120 then return false;
    end if;
    entry_day := (entry->>'date')::date;
    if first_day is not null and (entry_day < first_day or entry_day > coalesce(last_day, first_day)) then
      return false;
    end if;
    foreach key in array array['meeting_time', 'start_time'] loop
      if entry->>key is not null and (entry->>key !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or jsonb_typeof(entry->key) <> 'string') then return false;
      end if;
    end loop;
    if entry->>'note' is not null and (jsonb_typeof(entry->'note') <> 'string'
      or char_length(entry->>'note') > 300) then return false;
    end if;
  end loop;
  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end;
$$;

alter table public.competition_events
  add column schedule jsonb not null default '[]'::jsonb,
  add constraint competition_events_valid_schedule
    check (public.valid_competition_schedule(schedule, start_date, end_date));

commit;

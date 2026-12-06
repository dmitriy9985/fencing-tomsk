-- Minimal test fixture for the existing deployed queue and roles. No network, no secrets.
create table ffto_training_private.max_dispatch_control (
  singleton boolean primary key, active_since timestamptz, restore_notifications boolean not null
);
insert into ffto_training_private.max_dispatch_control values (true, now() - interval '1 minute', true);
create table ffto_training_private.max_notifications (
  id uuid primary key default gen_random_uuid(), slot_id text not null,
  original_date date not null, revision integer not null,
  status text not null check(status in ('regular','moved','cancelled')),
  before_start timestamp not null, before_end timestamp not null,
  after_start timestamp, after_end timestamp, reason text,
  expires_at timestamptz not null, created_at timestamptz not null default clock_timestamp(),
  next_attempt_at timestamptz not null default clock_timestamp(), started_at timestamptz,
  lease_until timestamptz, attempts integer not null default 0,
  state text not null default 'pending', error_code text, max_message_id text,
  unique(slot_id,original_date,revision)
);
alter table ffto_training_private.max_notifications enable row level security;
revoke all on ffto_training_private.max_notifications from public, anon, authenticated;
grant usage on schema ffto_training_private to service_role;
grant select, update on ffto_training_private.max_notifications to service_role;
grant select on ffto_training_private.max_dispatch_control to service_role;
create policy max_queue_fixture_service on ffto_training_private.max_notifications to service_role using (true) with check (true);
grant select on public.training_exceptions to service_role;
create policy training_fixture_service on public.training_exceptions for select to service_role using (true);

create table ffto_training_private.wake_count(id integer primary key, count integer not null);
insert into ffto_training_private.wake_count values(1, 0);
create function ffto_training_private.wake_max_dispatch() returns void
language sql as $$ update ffto_training_private.wake_count set count=count+1 where id=1 $$;
create function ffto_training_private.max_restore_needed(p_slot_id text, p_original_date date, p_revision integer)
returns boolean language sql stable set search_path = ''
as $$
  select coalesce((
    select n.status <> 'regular'
    from ffto_training_private.max_notifications n
    where n.slot_id = p_slot_id and n.original_date = p_original_date
      and n.revision < p_revision
      and (n.state in ('sent', 'unknown') or (n.status <> 'regular' and n.state = 'sending'))
    order by n.revision desc limit 1
  ), false)
$$;
create function ffto_training_private.enqueue_max_training_notification()
returns trigger language plpgsql as $$ begin return new; end $$;
create trigger enqueue_max_training_notification after insert or update of revision on public.training_exceptions
for each row execute function ffto_training_private.enqueue_max_training_notification();
CREATE OR REPLACE FUNCTION public.claim_max_training_notification(p_include_regular boolean)
 RETURNS TABLE(id uuid, attempts integer, status text, before_start timestamp without time zone, before_end timestamp without time zone, after_start timestamp without time zone, after_end timestamp without time zone, reason text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  as_of timestamptz := pg_catalog.clock_timestamp();
  cutover timestamptz;
  restorations_enabled boolean;
begin
  -- One MAX request across all concurrent workers.
  if not pg_catalog.pg_try_advisory_xact_lock(17127031, 190426) then
    return;
  end if;
  select active_since, restore_notifications into cutover, restorations_enabled
  from ffto_training_private.max_dispatch_control
  where singleton;
  if cutover is null then
    return;
  end if;

  update ffto_training_private.max_notifications n
  set state = 'unknown', error_code = 'lease_expired', lease_until = null
  where n.state = 'sending' and n.lease_until <= as_of;

  update ffto_training_private.max_notifications n
  set state = case when n.expires_at <= as_of then 'expired' else 'superseded' end
  where n.state = 'pending' and (
    n.created_at < cutover or n.expires_at <= as_of
    or not exists (
      select 1 from public.training_exceptions e
      where e.slot_id = n.slot_id and e.original_date = n.original_date
        and e.revision = n.revision and e.status = n.status
    )
    or (n.status = 'regular' and (
      not restorations_enabled
      or not ffto_training_private.max_restore_needed(n.slot_id, n.original_date, n.revision)
    ))
  );

  if exists (
    select 1 from ffto_training_private.max_notifications n
    where n.state = 'sending' or n.started_at > as_of - interval '650 milliseconds'
      or (n.error_code = 'rate_limited' and n.next_attempt_at > as_of)
  ) then
    return;
  end if;

  return query
  with due as (
    select n.id from ffto_training_private.max_notifications n
    where n.state = 'pending' and n.created_at >= cutover and n.next_attempt_at <= as_of
      -- Recheck here because finish can commit after the cleanup statement.
      and (n.status <> 'regular' or (
        p_include_regular and restorations_enabled
        and ffto_training_private.max_restore_needed(n.slot_id, n.original_date, n.revision)
      ))
    order by n.next_attempt_at, n.created_at, n.id
    limit 1
    for update skip locked
  )
  update ffto_training_private.max_notifications n
  set state = 'sending', attempts = n.attempts + 1, started_at = as_of,
      lease_until = as_of + interval '90 seconds'
  from due where n.id = due.id
  returning n.id, n.attempts, n.status, n.before_start, n.before_end,
            n.after_start, n.after_end, n.reason;
end;
$function$;
revoke all on function public.claim_max_training_notification(boolean) from public, anon, authenticated;
grant execute on function public.claim_max_training_notification(boolean) to service_role;

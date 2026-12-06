-- Deploy the backward-compatible MAX worker before enabling this RPC.
begin;
set local lock_timeout = '3s';

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'public.training_exceptions'::regclass
      and tgfoid = 'ffto_training_private.enqueue_max_training_notification()'::regprocedure
      and tgenabled in ('O', 'A')
  ) then
    raise exception 'The existing MAX notification trigger must be active before this migration.';
  end if;
end;
$$;

create table ffto_training_private.training_day_batches (
  id uuid primary key,
  day date not null,
  lessons jsonb not null check (jsonb_typeof(lessons) = 'array' and jsonb_array_length(lessons) > 0),
  reason text,
  restored_by_request uuid unique,
  applying_in xid8,
  cancel_notification_id uuid,
  restore_notification_id uuid
);
alter table ffto_training_private.training_day_batches enable row level security;
revoke all on ffto_training_private.training_day_batches from public, anon, authenticated, service_role;
create unique index training_day_one_active_batch
  on ffto_training_private.training_day_batches(day) where restored_by_request is null;

create function ffto_training_private.day_batch_max_reason(p_reason text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when p_reason is null then null
    when pg_catalog.translate(p_reason,
      'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя') in (
      'соревнования', 'турнир', 'соревнования в зале', 'в зале соревнования',
      'зал занят', 'закрытие зала', 'ремонт зала', 'технические работы',
      'погодные условия', 'санитарный день', 'праздничный день', 'выходной',
      'по организационным причинам', 'по техническим причинам', 'изменение расписания зала'
    ) then p_reason
    else 'подробности в расписании'
  end
$$;
revoke all on function ffto_training_private.day_batch_max_reason(text) from public, anon, authenticated, service_role;

-- In production the original trigger handles retries and individual updates.
-- Only rows belonging to the current day transaction bypass individual enqueue.
CREATE OR REPLACE FUNCTION ffto_training_private.enqueue_max_training_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  slot public.training_slots%rowtype;
  before_start timestamp;
  after_start timestamp;
  duration interval;
  clean_reason text;
  day_batch ffto_training_private.training_day_batches%rowtype;
  affected_day date;
  observed_at timestamptz := pg_catalog.clock_timestamp();
begin
  affected_day := case when tg_op = 'UPDATE' then coalesce(old.moved_date, old.original_date)
    else coalesce(new.moved_date, new.original_date) end;
  select b.* into day_batch
  from ffto_training_private.training_day_batches b
  where b.day = affected_day
    and b.restored_by_request is null
    and b.lessons @> jsonb_build_array(jsonb_build_object(
      'slot_id', new.slot_id, 'original_date', new.original_date));

  if found then
    if day_batch.applying_in is distinct from pg_catalog.pg_current_xact_id() then
      raise invalid_parameter_value using message = 'Занятие отменено вместе с днём. Используйте групповое восстановление.';
    end if;
    update ffto_training_private.max_notifications
      set state = 'superseded'
      where slot_id = new.slot_id and original_date = new.original_date
        and revision < new.revision and state = 'pending';
    return new;
  end if;

  -- A newer edit can invalidate the snapshot of a pending group restoration.
  update ffto_training_private.max_notifications n
    set state = 'superseded'
    from ffto_training_private.training_day_batches b
    where n.id = b.restore_notification_id and n.state = 'pending'
      and b.day = affected_day
      and b.lessons @> jsonb_build_array(jsonb_build_object(
        'slot_id', new.slot_id, 'original_date', new.original_date));

  if not exists (
    select 1 from ffto_training_private.max_dispatch_control
    where singleton and active_since <= observed_at
  ) then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.revision <= old.revision then
    return new;
  end if;

  update ffto_training_private.max_notifications
  set state = 'superseded'
  where slot_id = new.slot_id and original_date = new.original_date
    and revision < new.revision and state = 'pending';

  -- The pending-row update above arbitrates with the claim's row lock.
  -- A sending row may already have reached MAX and is resolved at claim time.
  if new.status = 'regular' and not (
    (select restore_notifications from ffto_training_private.max_dispatch_control where singleton)
    and ffto_training_private.max_restore_needed(new.slot_id, new.original_date, new.revision)
  ) then
    return new;
  end if;

  select * into strict slot from public.training_slots where id = new.slot_id;
  before_start := new.original_date + slot.starts_at;
  if tg_op = 'UPDATE' and new.status <> 'regular' then
    before_start := coalesce(old.moved_date + old.moved_time, before_start);
  end if;
  if new.status = 'moved' then
    after_start := new.moved_date + new.moved_time;
  end if;
  duration := slot.ends_at - slot.starts_at;

  clean_reason := ffto_training_private.day_batch_max_reason(nullif(pg_catalog.btrim(new.reason), ''));

  insert into ffto_training_private.max_notifications (
    slot_id, original_date, revision, status, before_start, before_end,
    after_start, after_end, reason, expires_at, created_at
  ) values (
    new.slot_id, new.original_date, new.revision, new.status, before_start, before_start + duration,
    after_start, after_start + duration, clean_reason,
    pg_catalog.timezone('Asia/Tomsk', coalesce(after_start, before_start)), observed_at
  ) on conflict (slot_id, original_date, revision) do nothing;

  if found then
    begin
      perform ffto_training_private.wake_max_dispatch();
    exception when others then
      -- The committed outbox can still be picked up by Cron if the wake fails.
      null;
    end;
  end if;
  return new;
end;
$function$;

create function ffto_training_private.training_day_change(
  p_day date, p_action text, p_reason text, p_expected jsonb, p_request uuid
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  batch ffto_training_private.training_day_batches%rowtype;
  lessons jsonb;
  snapshot jsonb;
  item record;
  lock_key integer;
  restored boolean := p_action = 'restore';
  reason_text text := nullif(pg_catalog.btrim(p_reason), '');
  max_reason text;
  message text;
  lines text;
  local_now timestamp;
  notice_at timestamptz;
  queue_id uuid;
  saved public.training_exceptions%rowtype;
  anchor public.training_exceptions%rowtype;
  first_start timestamp;
  first_end timestamp;
  moved_start timestamp;
  duration interval;
  control record;
  cancel_visible boolean := false;
begin
  if not exists (select 1 from public.admin_users where user_id = (select auth.uid())) then
    raise insufficient_privilege using message = 'Нет доступа к управлению тренировками.';
  end if;
  if p_day is null or not pg_catalog.isfinite(p_day)
    or p_action is null or p_action not in ('cancel', 'restore')
    or (p_expected is null) <> (p_request is null)
    or length(reason_text) > 200 or (restored and reason_text is not null)
    or (not restored and reason_text is null) then
    raise invalid_parameter_value using message = 'Проверьте день, действие и общую причину отмены.';
  end if;

  -- The same per-slot locks as change_training, in a stable order.
  lock table public.training_slots in share mode;
  for lock_key in select distinct pg_catalog.hashtext(id) from public.training_slots order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(17127031, lock_key);
  end loop;
  local_now := pg_catalog.timezone('Asia/Tomsk', pg_catalog.clock_timestamp());

  if p_request is not null then
    select * into batch from ffto_training_private.training_day_batches
      where id = p_request or restored_by_request = p_request;
    if found then
      if batch.day <> p_day or (restored and batch.restored_by_request is distinct from p_request)
        or (not restored and (batch.id is distinct from p_request or batch.reason is distinct from reason_text)) then
        raise invalid_parameter_value using message = 'Этот запрос уже использован для другого действия.';
      end if;
      return jsonb_build_object('saved', true, 'repeated', true);
    end if;
  end if;

  select * into batch from ffto_training_private.training_day_batches b
    where b.day = p_day and b.restored_by_request is null;
  if restored then
    if not found then
      raise invalid_parameter_value using message = 'На этот день нет групповой отмены.';
    end if;
    lessons := batch.lessons;
    if exists (
      select 1 from jsonb_to_recordset(lessons) as x(slot_id text, original_date date, revision integer, starts timestamp)
      left join public.training_exceptions e using (slot_id, original_date)
      where x.starts <= local_now or e.revision is distinct from x.revision + 1 or e.status is distinct from 'cancelled'
    ) then
      raise serialization_failure using message = 'Часть занятий уже изменилась или прошла. Групповой возврат недоступен.';
    end if;
  else
    if found then
      raise invalid_parameter_value using message = 'На этот день уже сохранена групповая отмена.';
    end if;
    with candidates as (
      select s.id, p_day as original_date, coalesce(e.revision,0) as revision,
        'regular'::text as status, null::date as moved_date, null::time as moved_time, null::text as reason,
        p_day + s.starts_at as starts, p_day + s.ends_at as ends
      from public.training_slots s
      left join public.training_exceptions e on e.slot_id = s.id and e.original_date = p_day
      where extract(isodow from p_day) = any(s.weekdays) and coalesce(e.status,'regular') = 'regular'
      union all
      select e.slot_id, e.original_date, e.revision, e.status, e.moved_date, e.moved_time, e.reason,
        e.moved_date + e.moved_time, e.moved_date + e.moved_time + (s.ends_at - s.starts_at)
      from public.training_exceptions e join public.training_slots s on s.id = e.slot_id
      where e.moved_date = p_day and e.status = 'moved'
    )
    select jsonb_agg(jsonb_build_object('slot_id', id, 'original_date', original_date, 'revision', revision,
      'status', status, 'moved_date', moved_date, 'moved_time', moved_time, 'reason', reason,
      'starts', starts, 'ends', ends) order by starts, id, original_date)
    into lessons from candidates where starts > local_now;
    if lessons is null then
      raise invalid_parameter_value using message = 'На выбранный день нет предстоящих занятий для отмены.';
    end if;
  end if;

  select string_agg('• ' || to_char(starts, 'HH24:MI') || '–' ||
    case when ends::date <> p_day then to_char(ends, 'DD.MM.YYYY, HH24:MI') else to_char(ends, 'HH24:MI') end,
    E'\n' order by starts, slot_id, original_date), min(starts)
    into lines, first_start
    from jsonb_to_recordset(lessons) as x(slot_id text, original_date date, starts timestamp, ends timestamp);
  max_reason := ffto_training_private.day_batch_max_reason(reason_text);
  message := (case when restored then 'Тренировки восстановлены' else 'Тренировки отменены' end)
    || ' · ' || to_char(p_day, 'DD.MM.YYYY') || E'\n' || lines
    || coalesce(E'\nПричина: ' || max_reason, '')
    || E'\nВремя Томска\nРасписание: https://fencing-tomsk.ru/training/';
  if length(message) > 4000 then
    raise invalid_parameter_value using message = 'Слишком много занятий для одного уведомления.';
  end if;

  snapshot := jsonb_build_object('day',p_day,'action',p_action,'batch_id',batch.id,'reason',reason_text,'lessons',lessons);
  if p_request is null then
    return jsonb_build_object('expected',snapshot,'message',message,'count',jsonb_array_length(lessons));
  end if;
  if snapshot is distinct from p_expected then
    raise serialization_failure using message = 'Расписание или причина изменились. Откройте новый предпросмотр.';
  end if;

  if not restored then
    insert into ffto_training_private.training_day_batches(id,day,lessons,reason,applying_in)
    values (p_request,p_day,lessons,reason_text,pg_catalog.pg_current_xact_id()) returning * into batch;
  else
    update ffto_training_private.training_day_batches
      set applying_in = pg_catalog.pg_current_xact_id() where id = batch.id;
    -- If MAX already claimed the cancellation it may be visible to parents.
    perform 1 from ffto_training_private.max_notifications where id = batch.cancel_notification_id for update;
    select coalesce(state in ('sent','sending','unknown'), false) into cancel_visible
      from ffto_training_private.max_notifications where id = batch.cancel_notification_id;
    update ffto_training_private.max_notifications set state='superseded'
      where id=batch.cancel_notification_id and state='pending';
  end if;

  for item in select * from jsonb_to_recordset(lessons) as x(
    slot_id text, original_date date, revision integer, status text, moved_date date,
    moved_time time, reason text, starts timestamp, ends timestamp
  ) order by starts, slot_id, original_date loop
    saved := ffto_training_private.change_training(item.slot_id, item.original_date,
      case when restored then item.status else 'cancelled' end,
      item.revision + case when restored then 1 else 0 end,
      case when restored then item.moved_date else null end,
      case when restored then item.moved_time else null end,
      case when restored then item.reason else reason_text end);
    -- Keep the original anchor when the cancellation may have been sent.
    -- Otherwise a restored transfer needs an anchor of its own, if present.
    if anchor.slot_id is null or (restored and not coalesce(cancel_visible,false)
      and saved.status = 'moved' and anchor.status <> 'moved') then
      anchor := saved;
      first_end := item.ends;
      moved_start := case when saved.status = 'moved' then item.starts else null end;
      duration := item.ends - item.starts;
    end if;
  end loop;

  notice_at := pg_catalog.clock_timestamp();
  select active_since, restore_notifications into control
    from ffto_training_private.max_dispatch_control where singleton;
  if control.active_since <= notice_at and (
    not restored or (control.restore_notifications and (coalesce(cancel_visible,false) or anchor.status = 'moved'))
  ) then
    insert into ffto_training_private.max_notifications(slot_id,original_date,revision,status,
      before_start,before_end,after_start,after_end,reason,expires_at,created_at)
    values(anchor.slot_id,anchor.original_date,anchor.revision,anchor.status,
      first_start,first_end,moved_start,moved_start + duration,
      E'FFTO-DAY-V1\n' || message,pg_catalog.timezone('Asia/Tomsk',first_start),notice_at)
    returning id into queue_id;
  end if;

  if restored then
    update ffto_training_private.training_day_batches set restored_by_request=p_request,
      restore_notification_id=queue_id, applying_in=null where id=batch.id;
  else
    update ffto_training_private.training_day_batches set cancel_notification_id=queue_id,
      applying_in=null where id=batch.id;
  end if;
  if queue_id is not null then
    begin
      perform ffto_training_private.wake_max_dispatch();
    exception when others then
      -- The existing Cron can pick up the committed row.
      null;
    end;
  end if;
  return jsonb_build_object('saved',true,'message',message,'queued',queue_id is not null);
end;
$$;

create function ffto_training_private.training_day_batches(p_from date, p_to date)
returns table(day date, members jsonb, restorable boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.admin_users where user_id = (select auth.uid())) then
    raise insufficient_privilege using message = 'Нет доступа к управлению тренировками.';
  end if;
  if p_from is null or p_to is null or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_to)
    or p_to < p_from or p_to - p_from > 6 then
    raise invalid_parameter_value using message = 'Выберите одну неделю.';
  end if;
  return query
  select b.day, items.members, items.restorable
  from ffto_training_private.training_day_batches b
  cross join lateral (
    select jsonb_agg(jsonb_build_object('slot_id',x.slot_id,'original_date',x.original_date)) members,
      bool_and(x.starts > pg_catalog.timezone('Asia/Tomsk', pg_catalog.statement_timestamp())) restorable,
      bool_or(x.original_date between p_from and p_to) original_in_period
    from jsonb_to_recordset(b.lessons) as x(slot_id text, original_date date, starts timestamp)
  ) items
  where b.restored_by_request is null and (b.day between p_from and p_to or items.original_in_period);
end;
$$;

create function public.training_day_batches(p_from date, p_to date)
returns table(day date, members jsonb, restorable boolean)
language sql security invoker set search_path = ''
as $$ select * from ffto_training_private.training_day_batches(p_from,p_to) $$;

create function public.training_day_change(
  p_day date, p_action text, p_reason text default null, p_expected jsonb default null, p_request uuid default null
) returns jsonb language sql security invoker set search_path = ''
as $$ select ffto_training_private.training_day_change(p_day,p_action,p_reason,p_expected,p_request) $$;

revoke all on function ffto_training_private.training_day_batches(date,date),
  ffto_training_private.training_day_change(date,text,text,jsonb,uuid),
  public.training_day_batches(date,date), public.training_day_change(date,text,text,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function ffto_training_private.training_day_batches(date,date),
  ffto_training_private.training_day_change(date,text,text,jsonb,uuid),
  public.training_day_batches(date,date), public.training_day_change(date,text,text,jsonb,uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;

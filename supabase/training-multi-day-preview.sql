-- T6/A8 additive local-only migration; apply after training-notification-format.sql.
-- No stored schedule, notification rows, delivery or MAX settings are modified.
begin;
set local lock_timeout = '3s';
create or replace function ffto_training_private.training_day_change(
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
  max_reason text := ffto_training_private.day_batch_max_reason(reason_text);
  full_day boolean := false;
  date_label text;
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
  notice_count integer := 0;
  skipped_started integer := 0;
  skipped_cancelled integer := 0;
  skipped_moved_out integer := 0;
begin
  if not exists (select 1 from public.admin_users where user_id = (select auth.uid())) then
    raise insufficient_privilege using message = 'Нет доступа к управлению тренировками.';
  end if;
  if p_day is null or not pg_catalog.isfinite(p_day)
    or p_action is null or p_action not in ('cancel', 'restore')
    or (p_expected is null) <> (p_request is null)
    or length(reason_text) > 200 or (restored and reason_text is not null)
    or (not restored and reason_text is not null and max_reason is null) then
    raise invalid_parameter_value using message = 'Проверьте день, действие и при наличии причину отмены.';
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
      filter (where starts > local_now),
      not coalesce(bool_or(starts <= local_now), false), count(*) filter(where starts <= local_now)
    into lessons, full_day, skipped_started from candidates;
    if lessons is null then
      raise invalid_parameter_value using message = 'На выбранный день нет предстоящих занятий для отмены.';
    end if;
    -- A day with outgoing moves or a different earlier cancellation needs its individual details.
    full_day := full_day and not exists (
      select 1 from public.training_exceptions e
      where (e.original_date = p_day and e.moved_date <> p_day and e.status in ('cancelled','moved'))
        or (coalesce(e.moved_date,e.original_date) = p_day and e.status = 'cancelled'
          and ffto_training_private.day_batch_max_reason(e.reason) is distinct from max_reason)
    );
  end if;

  select string_agg('• ' || to_char(starts, 'HH24:MI') || '–' ||
    case when ends::date <> p_day then to_char(ends, 'DD.MM.YYYY, HH24:MI') else to_char(ends, 'HH24:MI') end,
    E'\n' order by starts, slot_id, original_date), min(starts)
    into lines, first_start
    from jsonb_to_recordset(lessons) as x(slot_id text, original_date date, starts timestamp, ends timestamp);
  date_label := (array['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'])
      [extract(isodow from p_day)::int] || ', ' || extract(day from p_day)::int || ' '
    || (array['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'])
      [extract(month from p_day)::int] || '.';
  message := (case when restored then 'Тренировки восстановлены'
      when full_day then '❌ Все тренировки отменены' else 'Тренировки отменены' end)
    || E'\n\n' || date_label
    || case when full_day then '' else E'\n' || lines end
    || coalesce(E'\nПричина: ' || max_reason, '')
    || E'\n\nРасписание: https://fencing-tomsk.ru/training/';
  if length(message) > 4000 then
    raise invalid_parameter_value using message = 'Слишком много занятий для одного уведомления.';
  end if;

  -- Determine exactly whether this transaction would enqueue one notification. A
  -- restoration's cancellation queue row is locked on commit before comparing
  -- the preview; if MAX claimed it meanwhile the expected token becomes stale.
  notice_at := pg_catalog.clock_timestamp();
  if p_request is not null then
    perform 1 from ffto_training_private.max_dispatch_control where singleton for share;
  end if;
  select active_since, restore_notifications into control from ffto_training_private.max_dispatch_control where singleton;
  if restored then
    if p_request is not null then
      perform 1 from ffto_training_private.max_notifications where id=batch.cancel_notification_id for update;
    end if;
    select state in ('sent','sending','unknown') into cancel_visible from ffto_training_private.max_notifications where id=batch.cancel_notification_id;
  else
    select count(*) into skipped_cancelled from public.training_exceptions e
      where e.status='cancelled' and coalesce(e.moved_date,e.original_date)=p_day;
    select count(*) into skipped_moved_out from public.training_exceptions e
      where e.status='moved' and e.original_date=p_day and e.moved_date<>p_day;
  end if;
  if control.active_since <= notice_at and (not restored or (control.restore_notifications and
      (coalesce(cancel_visible,false) or exists(select 1 from jsonb_to_recordset(lessons) as x(status text) where x.status='moved')))) then
    notice_count:=1;
  end if;

  snapshot := jsonb_build_object('day',p_day,'action',p_action,'batch_id',batch.id,'reason',reason_text,
    'lessons',lessons,'full_day',full_day,'notice_count',notice_count,
    'skipped_started',skipped_started,'skipped_cancelled',skipped_cancelled,'skipped_moved_out',skipped_moved_out);
  if p_request is null then
    return jsonb_build_object('expected',snapshot,'message',message,'count',jsonb_array_length(lessons),
      'notice_count',notice_count,'restore_before',first_start,'skipped_started',skipped_started,'skipped_cancelled',skipped_cancelled,'skipped_moved_out',skipped_moved_out);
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

  if notice_count=1 then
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

-- Read-only reconciliation by the same per-date idempotency key; never returns
-- recipient, content, token, error details, or a mechanism to retry delivery.
create function public.training_day_request_status(p_requests uuid[])
returns table(request_id uuid, day date, action text, saved boolean, delivery text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then
  raise insufficient_privilege using message='Нет доступа к управлению тренировками.';
 end if;
 if p_requests is null or cardinality(p_requests)>31 or array_position(p_requests,null) is not null then
  raise invalid_parameter_value using message='Проверьте идентификаторы запросов.';
 end if;
 return query select ids.id,b.day,case when b.id is null then null when ids.id=b.id then 'cancel' else 'restore' end,
  b.id is not null,case when b.id is null then 'not_found' when q.id is null then 'saved'
   when q.state in ('pending','sending') then 'queued' when q.state='sent' then 'sent'
   when q.state='unknown' then 'unknown' when q.state in ('expired','superseded') then q.state else 'error' end
 from (select distinct unnest(p_requests) id) ids
 left join ffto_training_private.training_day_batches b on ids.id=b.id or ids.id=b.restored_by_request
 left join ffto_training_private.max_notifications q on q.id=case when ids.id=b.id then b.cancel_notification_id else b.restore_notification_id end;
end $$;
revoke all on function public.training_day_request_status(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.training_day_request_status(uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;

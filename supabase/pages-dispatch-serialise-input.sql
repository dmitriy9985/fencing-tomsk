create or replace function ffto_pages.dispatch()
returns void
language plpgsql
security invoker
set search_path = pg_catalog
as $dispatch$
declare
  slot_start timestamptz := date_bin(interval '15 minutes', clock_timestamp(), '2000-01-01 UTC'::timestamptz);
  token text;
  expires_on date;
  headers ffto_pages.http_header[];
  response ffto_pages.http_response;
  api constant text := 'https://api.github.com/repos/dmitriy9985/fencing-tomsk/actions/workflows/public-pages.yml';
begin
  -- One attempt per slot, plus a transaction lock across overlapping calls.
  if not pg_try_advisory_xact_lock(20261204, 15) then return; end if;
  delete from ffto_pages.dispatch_log where slot < slot_start - interval '30 days';
  insert into ffto_pages.dispatch_log values (slot_start, 'started', null) on conflict do nothing;
  if not found then return; end if;

  begin
    select decrypted_secret into token from vault.decrypted_secrets where name = 'ffto_pages_github_token';
    select decrypted_secret::date into expires_on from vault.decrypted_secrets where name = 'ffto_pages_github_expires_on';
    if token is null or expires_on is null then
      update ffto_pages.dispatch_log set status = 'credentials_missing' where slot = slot_start;
      return;
    end if;
    if expires_on <= (now() at time zone 'UTC')::date then
      update ffto_pages.dispatch_log set status = 'token_expired' where slot = slot_start;
      return;
    end if;

    perform ffto_pages.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');
    headers := array[
      ffto_pages.http_header('Authorization', 'Bearer ' || token),
      ffto_pages.http_header('Accept', 'application/vnd.github+json'),
      ffto_pages.http_header('User-Agent', 'ffto-pages-cron')
    ];
    select * into response from ffto_pages.http((
      'GET', api || '/runs?branch=main&per_page=20', headers, null, null
    )::ffto_pages.http_request);
    if response.status <> 200 then
      update ffto_pages.dispatch_log set status = 'list_error', http_status = response.status where slot = slot_start;
      return;
    end if;
    if exists (select 1 from jsonb_array_elements(response.content::jsonb->'workflow_runs') r
               where r->>'status' <> 'completed') then
      update ffto_pages.dispatch_log set status = 'workflow_busy' where slot = slot_start;
      return;
    end if;
    select * into response from ffto_pages.http((
      'POST', api || '/dispatches', headers, 'application/json',
      jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object(
        'source', 'supabase-cron', 'token_days_left', (expires_on - (now() at time zone 'UTC')::date)::text
      ))::text
    )::ffto_pages.http_request);
    update ffto_pages.dispatch_log
      set status = case when response.status in (200,204) then 'accepted' else 'dispatch_error' end,
          http_status = response.status where slot = slot_start;
  exception when others then
    -- Keep only a fixed status. Exception strings or HTTP bodies can contain secrets.
    update ffto_pages.dispatch_log set status = 'request_failed' where slot = slot_start;
  end;
end;
$dispatch$;

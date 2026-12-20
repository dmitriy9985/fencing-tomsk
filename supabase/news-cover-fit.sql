-- Apply only after news-blocks.sql. This does not rewrite existing news or photo rows.
begin;

alter table public.news add column if not exists cover_fit text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.news'::regclass
      and conname = 'news_cover_fit_valid'
  ) then
    alter table public.news add constraint news_cover_fit_valid
      check (cover_fit is null or cover_fit in ('contain', 'cover'));
  end if;
end;
$$;

-- An additional RPC arity preserves the existing endpoint and its legacy callers.
-- Both writes run inside one request transaction and under the caller's RLS rules.
create or replace function public.save_news_article(
  p_id bigint, p_expected_updated_at timestamptz, p_news jsonb, p_blocks jsonb,
  p_photos jsonb, p_removed_ids bigint[], p_cover_fit text
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  result jsonb;
  affected integer;
begin
  if p_cover_fit is not null and p_cover_fit not in ('contain', 'cover') then
    raise exception 'Недопустимый режим обложки' using errcode = '23514';
  end if;
  -- The original function performs admin authorization, optimistic locking and asset validation.
  result := public.save_news_article(p_id, p_expected_updated_at, p_news, p_blocks, p_photos, p_removed_ids);
  update public.news set cover_fit = p_cover_fit
    where id = (result ->> 'id')::bigint;
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'NEWS_CHANGED' using errcode = 'PT409';
  end if;
  return result;
end;
$$;

revoke all on function public.save_news_article(bigint,timestamptz,jsonb,jsonb,jsonb,bigint[],text)
  from public, anon, authenticated;
grant execute on function public.save_news_article(bigint,timestamptz,jsonb,jsonb,jsonb,bigint[],text)
  to authenticated;

commit;

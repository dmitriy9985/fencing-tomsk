-- Additive. Apply after news-multiple-photos.sql and cover-position.sql.
-- Existing articles (NULL) remain ordinary Markdown articles.
begin;

alter table public.news add column if not exists content_blocks jsonb;

create or replace function public.valid_news_content_blocks(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  b jsonb; cell jsonb; row_data jsonb; path text;
  used_paths text[] := '{}';
  columns_count integer;
begin
  if jsonb_typeof(doc) is distinct from 'object' or pg_column_size(doc) > 160000 then return false; end if;
  if doc - array['version','blocks'] <> '{}'::jsonb or doc->'version' is distinct from '1'::jsonb
     or jsonb_typeof(doc->'blocks') is distinct from 'array' then return false; end if;
  if jsonb_array_length(doc->'blocks') not between 1 and 60 then return false; end if;

  for b in select value from jsonb_array_elements(doc->'blocks') loop
    if jsonb_typeof(b) is distinct from 'object' then return false; end if;
    case b->>'type'
    when 'text' then
      if b - array['type','text'] <> '{}'::jsonb or jsonb_typeof(b->'text') is distinct from 'string'
         or char_length(btrim(b->>'text')) not between 1 and 10000 then return false; end if;
    when 'photos' then
      if b - array['type','paths'] <> '{}'::jsonb or jsonb_typeof(b->'paths') is distinct from 'array'
        then return false; end if;
      if jsonb_array_length(b->'paths') not between 1 and 10 then return false; end if;
      for cell in select value from jsonb_array_elements(b->'paths') loop
        if jsonb_typeof(cell) is distinct from 'string' then return false; end if;
        path := cell #>> '{}';
        if char_length(path) not between 1 and 500 or path !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'
           or path ~ '(^|/)\.{1,2}(/|$)|//|/$' or path = any(used_paths)
           or cardinality(used_paths) >= 10 then return false; end if;
        used_paths := array_append(used_paths,path);
      end loop;
    when 'table' then
      if b - array['type','caption','headers','rows'] <> '{}'::jsonb
         or jsonb_typeof(b->'caption') is distinct from 'string'
         or char_length(btrim(b->>'caption')) not between 1 and 180
         or jsonb_typeof(b->'headers') is distinct from 'array'
         or jsonb_typeof(b->'rows') is distinct from 'array' then return false; end if;
      columns_count := jsonb_array_length(b->'headers');
      if columns_count not between 1 and 8 or jsonb_array_length(b->'rows') not between 1 and 50
        then return false; end if;
      for cell in select value from jsonb_array_elements(b->'headers') loop
        if jsonb_typeof(cell) is distinct from 'string' or char_length(btrim(cell #>> '{}')) not between 1 and 100
          then return false; end if;
      end loop;
      for row_data in select value from jsonb_array_elements(b->'rows') loop
        if jsonb_typeof(row_data) is distinct from 'array' then return false; end if;
        if jsonb_array_length(row_data) <> columns_count then return false; end if;
        for cell in select value from jsonb_array_elements(row_data) loop
          if jsonb_typeof(cell) is distinct from 'string' or char_length(cell #>> '{}') > 300 then return false; end if;
        end loop;
      end loop;
    else return false;
    end case;
  end loop;
  return true;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.news'::regclass
                 and conname='news_content_blocks_valid') then
    alter table public.news add constraint news_content_blocks_valid
      check (content_blocks is null or public.valid_news_content_blocks(content_blocks));
  end if;
end;
$$;

-- Storage uploads precede this RPC. Only after DB success does the client clean up replaced files.
-- Legacy clients can still read/write the old columns; no legacy text is rewritten by the migration.
create or replace function public.save_news_article(
  p_id bigint, p_expected_updated_at timestamptz, p_news jsonb, p_blocks jsonb,
  p_photos jsonb, p_removed_ids bigint[]
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  editor uuid := (select auth.uid());
  article public.news%rowtype;
  old_article public.news%rowtype;
  photo public.news_photos%rowtype;
  photo_data jsonb; removed_path text; path text;
  retired text[] := '{}'; updated_ids bigint[] := '{}';
  result jsonb;
  saved_id bigint;
  sort_index integer := 0;
  n integer;
begin
  if editor is null or not exists(select 1 from public.admin_users where user_id=editor) then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if p_blocks = 'null'::jsonb then p_blocks := null; end if;
  if p_blocks is not null and not public.valid_news_content_blocks(p_blocks) then
    raise exception 'Проверьте структуру блоков новости' using errcode='23514';
  end if;
  if jsonb_typeof(p_news) is distinct from 'object' or jsonb_typeof(p_photos) is distinct from 'array' then
    raise exception 'Некорректный формат записи' using errcode='23514';
  end if;
  if jsonb_array_length(p_photos) > 10 or coalesce(cardinality(p_removed_ids),0)>10 then
    raise exception 'Допускается до 10 дополнительных фотографий' using errcode='23514';
  end if;

  select * into article from jsonb_populate_record(null::public.news,p_news);
  if p_id is not null then
    select * into old_article from public.news where id=p_id and updated_at=p_expected_updated_at for update;
    if not found then raise exception 'NEWS_CHANGED' using errcode='PT409'; end if;
  end if;
  if article.image_path is distinct from old_article.image_path or article.image_url is distinct from old_article.image_url then
    if article.image_path is null or article.image_url is null
       or strpos(article.image_path,editor::text||'/')<>1
       or article.image_path !~ '^[A-Za-z0-9-]+/[A-Za-z0-9-]+\.(jpg|png|webp)$'
       or article.image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/news-images/'
       or article.image_url <> split_part(article.image_url,'/storage/v1/object/public/news-images/',1)
                                ||'/storage/v1/object/public/news-images/'||article.image_path then
      raise exception 'Некорректная ссылка обложки' using errcode='23514';
    end if;
  end if;
  if p_id is null then
    insert into public.news (title,date,date_label,summary,content,image_url,image_path,cover_position,published,content_blocks)
      values (article.title,article.date,article.date_label,article.summary,article.content,article.image_url,
              article.image_path,article.cover_position,article.published,p_blocks) returning id into saved_id;
  else
    update public.news n set
      title=article.title,date=article.date,date_label=article.date_label,summary=article.summary,content=article.content,
      image_url=article.image_url,image_path=article.image_path,published=article.published,content_blocks=p_blocks,
      cover_position=case when p_news ? 'cover_position' then article.cover_position else n.cover_position end
      where n.id=p_id returning n.id into saved_id;
    if old_article.image_path is not null and old_article.image_path is distinct from article.image_path then
      retired := array_append(retired,old_article.image_path);
    end if;
  end if;

  -- Verify ownership by news_id as well as by row ID, and reject partial deletes.
  if cardinality(p_removed_ids)>0 then
    n := 0;
    for removed_path in delete from public.news_photos
        where news_id=saved_id and id=any(p_removed_ids) returning image_path loop
      retired := array_append(retired,removed_path); n:=n+1;
    end loop;
    if n<>cardinality(p_removed_ids) then raise exception 'NEWS_CHANGED' using errcode='PT409'; end if;
  end if;

  for photo_data in select value from jsonb_array_elements(p_photos) loop
    select * into photo from jsonb_populate_record(null::public.news_photos,photo_data);
    if photo.id is null then
      if photo.image_path is null or photo.image_url is null
         or strpos(photo.image_path,editor::text||'/additional/')<>1
         or photo.image_path !~ '^[A-Za-z0-9-]+/additional/[A-Za-z0-9-]+\.(jpg|png|webp)$'
         or photo.image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/news-images/'
         or photo.image_url <> split_part(photo.image_url,'/storage/v1/object/public/news-images/',1)
                              ||'/storage/v1/object/public/news-images/'||photo.image_path
         or exists(select 1 from public.news_photos f where f.image_path=photo.image_path) then
        raise exception 'Некорректный или повторный адрес фото' using errcode='23514';
      end if;
      insert into public.news_photos (news_id,image_url,image_path,caption,alt_text,sort_order)
        values(saved_id,photo.image_url,photo.image_path,photo.caption,photo.alt_text,sort_index)
        returning id into photo.id;
    else
      if photo.id=any(updated_ids) then raise exception 'Повтор фотографии' using errcode='23514'; end if;
      update public.news_photos set caption=photo.caption,alt_text=photo.alt_text,sort_order=sort_index
        where id=photo.id and news_id=saved_id and image_path=photo.image_path;
      if not found then raise exception 'NEWS_CHANGED' using errcode='PT409'; end if;
    end if;
    updated_ids:=array_append(updated_ids,photo.id); sort_index:=sort_index+1;
  end loop;

  if (select count(*) from public.news_photos where news_id=saved_id) <> cardinality(updated_ids) then
    raise exception 'NEWS_CHANGED' using errcode='PT409';
  end if;
  -- Each inline path must resolve exactly once to a photo belonging to this article.
  for path in select p.value #>> '{}' from jsonb_array_elements(p_blocks->'blocks') b(value)
    cross join lateral jsonb_array_elements(
      case when b.value->>'type'='photos' then b.value->'paths' else '[]'::jsonb end) p(value)
  loop
    if (select count(*) from public.news_photos f where f.news_id=saved_id and f.image_path=path)<>1 then
      raise exception 'Сначала добавьте к новости фотографии, указанные в блоках' using errcode='23514';
    end if;
  end loop;
  select jsonb_build_object('id',id,'updated_at',updated_at,
    'retired_paths',coalesce((select jsonb_agg(p) from unnest(retired) p
      where not exists (select 1 from public.news x where x.image_path=p)
        and not exists (select 1 from public.news_photos f where f.image_path=p)), '[]'::jsonb))
    into result from public.news where id=saved_id;
  return result;
end;
$$;

revoke all on function public.save_news_article(bigint,timestamptz,jsonb,jsonb,jsonb,bigint[])
  from public, anon, authenticated;
grant execute on function public.save_news_article(bigint,timestamptz,jsonb,jsonb,jsonb,bigint[]) to authenticated;
notify pgrst, 'reload schema';
commit;

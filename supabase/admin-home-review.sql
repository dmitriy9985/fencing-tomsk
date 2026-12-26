-- T7/A9 local-only additive migration after admin-safety.sql (T2).
-- Existing home_content fields, no row rewrite, no new table or storage operation.
begin;
create function public.admin_home_revision_write(p_id bigint,p_expected_updated_at timestamptz,p_fields jsonb,p_delete boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); old_home public.home_content%rowtype; new_home public.home_content%rowtype; revision timestamptz; changed boolean; retired text[]:='{}';
begin
 if actor is null or not exists(select 1 from public.admin_users where user_id=actor) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_id is distinct from 1 or p_delete is distinct from false or jsonb_typeof(p_fields) is distinct from 'object'
  or exists(select 1 from jsonb_object_keys(p_fields) k where k not in ('hero_kicker','hero_title','hero_subtitle','hero_image_url','hero_image_path','hero_image_alt','about_title','about_text','hero_image_reviewed'))
  or p_fields-'hero_image_reviewed'='{}'::jsonb then raise exception 'Invalid home fields' using errcode='22023';end if;
 select * into old_home from public.home_content where id=1 for update;
 if not found or p_expected_updated_at is null or old_home.updated_at is distinct from p_expected_updated_at then
  raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 select * into new_home from pg_catalog.jsonb_populate_record(old_home,p_fields-'hero_image_reviewed');
 changed:=new_home.hero_image_path is distinct from old_home.hero_image_path or new_home.hero_image_url is distinct from old_home.hero_image_url;
 if changed then
  if p_fields->'hero_image_reviewed' is distinct from 'true'::jsonb or not(p_fields?'hero_image_alt')
   or nullif(btrim(new_home.hero_image_alt),'') is null then
    raise exception 'Подтвердите описание новой фотографии' using errcode='22023';end if;
  -- Exact checked-in fallback may be explicitly recorded without upload. Legacy empty URLs stay unchanged.
  if not(nullif(btrim(old_home.hero_image_url),'') is null and old_home.hero_image_path is null and new_home.hero_image_path is null and new_home.hero_image_url='/images/life/master-skiy-fencing-20261214.webp') and (new_home.hero_image_path is null or new_home.hero_image_path !~ ('^'||actor::text||'/home/[0-9a-z-]+\.(jpg|jpeg|png|webp)$')
   or new_home.hero_image_url is null or new_home.hero_image_url !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/site-images/'
   or right(new_home.hero_image_url,length('/storage/v1/object/public/site-images/'||new_home.hero_image_path)) is distinct from '/storage/v1/object/public/site-images/'||new_home.hero_image_path
   or not exists(select 1 from storage.objects where bucket_id='site-images' and name=new_home.hero_image_path)) then
    raise exception 'Новое изображение должно быть загружено в существующее хранилище сайта' using errcode='22023';end if;
 elsif nullif(btrim(old_home.hero_image_url),'') is null and new_home.hero_image_alt is distinct from old_home.hero_image_alt then
  raise exception 'Явно выберите текущий кадр или загрузите новое изображение для изменения подписи' using errcode='22023';
 end if;
 update public.home_content set hero_kicker=new_home.hero_kicker,hero_title=new_home.hero_title,hero_subtitle=new_home.hero_subtitle,
  hero_image_url=new_home.hero_image_url,hero_image_path=new_home.hero_image_path,hero_image_alt=new_home.hero_image_alt,
  about_title=new_home.about_title,about_text=new_home.about_text where id=1 and updated_at=p_expected_updated_at returning updated_at into revision;
 if revision is null then raise exception 'REVISION_CHANGED' using errcode='PT409';end if;
 if old_home.hero_image_path is distinct from new_home.hero_image_path and old_home.hero_image_path is not null then retired:=array[old_home.hero_image_path];end if;
 return jsonb_build_object('id',1,'updated_at',revision,'retired_bucket',case when cardinality(retired)>0 then 'site-images' end,'retired_paths',to_jsonb(retired));
end $$;
revoke all on function public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.admin_home_revision_write(bigint,timestamptz,jsonb,boolean) to authenticated;
-- Public read policy retained. Prevent direct home writes bypassing version and review.
revoke insert,update on public.home_content from authenticated;
-- T2 revision router: exact P0 body, only following home-only dispatch added.
-- If T3 expands this router, merge the single dispatch into that newer body before integration.
create or replace function public.admin_revision_write(p_table text,p_id bigint,p_expected_updated_at timestamptz,p_fields jsonb,p_delete boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare allowed text[]; cols text; setters text; selectors text; row_id bigint; rev timestamptz; row_before jsonb; retired text[]:='{}'; retired_bucket text;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_table='home_content' then return public.admin_home_revision_write(p_id,p_expected_updated_at,p_fields,p_delete); end if;
 allowed := case p_table
  when 'competition_events' then array['title','date_precision','start_date','end_date','date_month','date_year','location','description','category_label','short_label','participant_groups','schedule','weapon_label','start_time','meeting_time','time_zone','organizer_contact','regulation_url','document_title','document_url','published','status_override','eligibility_note']
  when 'gallery_albums' then array['title','description','event_date','event_id','published','sort_order']
  when 'gallery_photos' then array['album_id','image_url','image_path','caption','alt_text','sort_order','cover_position']
  when 'home_content' then array['hero_kicker','hero_title','hero_subtitle','hero_image_url','hero_image_path','about_title','about_text']
  when 'news' then array['published']
  when 'competition_results' then array['published']
  when 'competition_partners' then array[]::text[]
  else null end;
 if allowed is null or p_delete is null or jsonb_typeof(p_fields) is distinct from 'object'
    or exists(select 1 from jsonb_object_keys(p_fields) k where not k=any(allowed)) then
   raise exception 'Invalid revision target or fields' using errcode='22023';
 end if;
 if (p_delete and (p_id is null or p_fields<>'{}'::jsonb or p_table='home_content'))
    or (p_id is null and p_table in ('home_content','news','competition_partners','competition_results')) then
   raise exception 'Invalid operation' using errcode='22023';
 end if;
 if p_id is not null then
   if p_expected_updated_at is null then raise exception 'REVISION_REQUIRED' using errcode='PT409'; end if;
   execute format('select to_jsonb(t),updated_at from public.%I t where id=$1 for update',p_table)
     into row_before,rev using p_id;
   if row_before is null or rev is distinct from p_expected_updated_at then
     raise exception 'REVISION_CHANGED' using errcode='PT409';
   end if;
 end if;
 if p_delete then
   -- Parent lock excludes new referencing FK rows until end of transaction.
   if p_table='competition_events' and (
    exists(select 1 from public.competition_results where event_id=p_id)
    or exists(select 1 from public.gallery_albums where event_id=p_id)
    or exists(select 1 from public.competition_event_partners where event_id=p_id)
   ) then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409'; end if;
   -- A published result must go through T1's publication checks before deletion.
   if p_table='competition_results' and coalesce((row_before->>'published')::boolean,false) then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409'; end if;
   if p_table='gallery_albums' and (row_before->>'event_id') is not null then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409'; end if;
   if p_table='news' and exists(select 1 from public.competition_results where news_id=p_id)
    then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409'; end if;
   if p_table='competition_partners' and exists(select 1 from public.competition_event_partners where partner_id=p_id)
    then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409'; end if;
   if p_table='news' then
     retired_bucket:='news-images';retired:=array_append(retired,row_before->>'image_path');
     retired:=retired||coalesce((select array_agg(image_path) from public.news_photos where news_id=p_id),'{}');
   elsif p_table='gallery_albums' then
     retired_bucket:='gallery-images';retired:=coalesce((select array_agg(image_path) from public.gallery_photos where album_id=p_id),'{}');
   elsif p_table='gallery_photos' then retired_bucket:='gallery-images';retired:=array_append(retired,row_before->>'image_path');
   elsif p_table='competition_partners' then retired_bucket:='partner-logos';retired:=array_append(retired,row_before->>'logo_path');
   end if;
   execute format('delete from public.%I where id=$1 and updated_at=$2 returning id',p_table)
     into row_id using p_id,p_expected_updated_at;
   if row_id is null then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
   return jsonb_build_object('id',row_id,'deleted',true,'retired_bucket',retired_bucket,'retired_paths',to_jsonb(array_remove(retired,null)));
 end if;
 if p_fields='{}'::jsonb then raise exception 'No fields' using errcode='22023'; end if;
 if p_id is not null and p_table='gallery_photos' and (p_fields?'image_path' or p_fields?'image_url')
    then raise exception 'Existing photo path is immutable' using errcode='22023'; end if;
 select string_agg(format('%I',k),',' order by k),
        string_agg(format('%I = v.%I',k,k),',' order by k),
        string_agg(format('v.%I',k),',' order by k)
 into cols,setters,selectors from jsonb_object_keys(p_fields) k;
 if p_id is null then
   execute format('insert into public.%I(%s) select %s from jsonb_populate_record(null::public.%I,$1) v returning id,updated_at',p_table,cols,selectors,p_table)
     into row_id,rev using p_fields;
 else
   execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) v where t.id=$2 and t.updated_at=$3 returning t.id,t.updated_at',p_table,setters,p_table)
     into row_id,rev using p_fields,p_id,p_expected_updated_at;
 end if;
 if row_id is null then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
 if p_table='home_content' and (p_fields?'hero_image_path') and (row_before->>'hero_image_path') is distinct from (p_fields->>'hero_image_path') then
  retired_bucket:='site-images';retired:=array_append(retired,row_before->>'hero_image_path');
 end if;
 return jsonb_build_object('id',row_id,'updated_at',rev,'retired_bucket',retired_bucket,'retired_paths',to_jsonb(array_remove(retired,null)));
end;
$$;
revoke all on function public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.admin_revision_write(text,bigint,timestamptz,jsonb,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;

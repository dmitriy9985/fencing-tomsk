-- T2: additive-only, run after existing schema and RPC scripts. No data rewrites except partner revision.
begin;
alter table public.competition_partners add column if not exists updated_at timestamptz not null default now();
create or replace function public.t2_bump_revision() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin new.updated_at=greatest(clock_timestamp(),old.updated_at+interval '1 microsecond');return new;end;
$$;
-- Existing triggers use now(). Replace the trigger function only on T2 tables;
-- results' old trigger and RPC remain unchanged for T1.
drop trigger if exists set_competition_events_updated_at on public.competition_events;
create trigger set_competition_events_updated_at before update on public.competition_events for each row execute function public.t2_bump_revision();
drop trigger if exists set_gallery_albums_updated_at on public.gallery_albums;
create trigger set_gallery_albums_updated_at before update on public.gallery_albums for each row execute function public.t2_bump_revision();
drop trigger if exists set_gallery_photos_updated_at on public.gallery_photos;
create trigger set_gallery_photos_updated_at before update on public.gallery_photos for each row execute function public.t2_bump_revision();
drop trigger if exists set_home_content_updated_at on public.home_content;
create trigger set_home_content_updated_at before update on public.home_content for each row execute function public.t2_bump_revision();
-- The news cover-fit wrapper historically returns the first article revision; the
-- T2 receipt captures the final revision after all content/photo/cover changes.
drop trigger if exists set_news_updated_at on public.news;
create trigger set_news_updated_at before update on public.news for each row execute function public.t2_bump_revision();

create or replace function public.t2_child_revision() returns trigger language plpgsql
security invoker set search_path = '' as $$
declare old_id bigint;new_id bigint;
begin
 if tg_table_name='gallery_photos' then
  if tg_op<>'INSERT' then old_id:=old.album_id;end if;
  if tg_op<>'DELETE' then new_id:=new.album_id;end if;
  update public.gallery_albums set updated_at=clock_timestamp() where id in(old_id,new_id);
 elsif tg_table_name='news_photos' then
  if tg_op<>'INSERT' then old_id:=old.news_id;end if;
  if tg_op<>'DELETE' then new_id:=new.news_id;end if;
  update public.news set updated_at=clock_timestamp() where id in(old_id,new_id);
 end if;
 if tg_op='DELETE' then return old;else return new;end if;
end;
$$;
drop trigger if exists t2_album_child_revision on public.gallery_photos;
create trigger t2_album_child_revision after insert or update or delete on public.gallery_photos for each row execute function public.t2_child_revision();
drop trigger if exists t2_news_child_revision on public.news_photos;
create trigger t2_news_child_revision after insert or update or delete on public.news_photos for each row execute function public.t2_child_revision();

-- Changes to associations invalidate partner editor as well as changes to fields.
drop trigger if exists t2_partner_revision on public.competition_partners;
create trigger t2_partner_revision before update on public.competition_partners
for each row execute function public.t2_bump_revision();
create or replace function public.t2_partner_links_revision() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
 if tg_op='DELETE' then
  update public.competition_partners set updated_at=clock_timestamp() where id=old.partner_id;
  return old;
 end if;
 update public.competition_partners set updated_at=clock_timestamp() where id=new.partner_id;
 return new;
end;
$$;
drop trigger if exists t2_partner_links_revision on public.competition_event_partners;
create trigger t2_partner_links_revision after insert or delete on public.competition_event_partners
for each row execute function public.t2_partner_links_revision();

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
  return jsonb_set(result,'{updated_at}',to_jsonb((select updated_at from public.news where id=(result->>'id')::bigint)));
end;
$$;


-- Receipts contain only a digest and minimal result (never the editor payload).
-- Only the actual administrator/actor can see or create own receipts. No public grant.
create schema if not exists ffto_admin_internal;
revoke all on schema ffto_admin_internal from public,anon;
grant usage on schema ffto_admin_internal to authenticated;
create table if not exists ffto_admin_internal.admin_operation_receipts (
 actor uuid not null,
 request_id uuid not null,
 digest text not null,
 result jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 primary key(actor,request_id)
);
alter table ffto_admin_internal.admin_operation_receipts enable row level security;
revoke all on ffto_admin_internal.admin_operation_receipts from public,anon,authenticated;
grant select,insert,delete on ffto_admin_internal.admin_operation_receipts to authenticated;
drop policy if exists "T2 receipt read" on ffto_admin_internal.admin_operation_receipts;
create policy "T2 receipt read" on ffto_admin_internal.admin_operation_receipts for select to authenticated
using (actor=(select auth.uid()) and exists(select 1 from public.admin_users where user_id=(select auth.uid())));
drop policy if exists "T2 receipt insert" on ffto_admin_internal.admin_operation_receipts;
create policy "T2 receipt insert" on ffto_admin_internal.admin_operation_receipts for insert to authenticated
with check (actor=(select auth.uid()) and exists(select 1 from public.admin_users where user_id=(select auth.uid())));
drop policy if exists "T2 receipt prune" on ffto_admin_internal.admin_operation_receipts;
create policy "T2 receipt prune" on ffto_admin_internal.admin_operation_receipts for delete to authenticated
using (actor=(select auth.uid()) and created_at < clock_timestamp()-interval '8 days'
 and exists(select 1 from public.admin_users where user_id=(select auth.uid())));

-- Retired paths are only candidates; reference checks must be repeated before any
-- separately approved cleanup. No Storage DELETE in this migration or frontend.
create table if not exists ffto_admin_internal.admin_retired_assets (
 bucket text not null check(bucket in ('news-images','gallery-images','site-images','partner-logos')),
 path text not null,
 noted_at timestamptz not null default clock_timestamp(),
 primary key(bucket,path)
);
alter table ffto_admin_internal.admin_retired_assets enable row level security;
revoke all on ffto_admin_internal.admin_retired_assets from public,anon,authenticated;
grant select,insert on ffto_admin_internal.admin_retired_assets to authenticated;
drop policy if exists "T2 retired read" on ffto_admin_internal.admin_retired_assets;
create policy "T2 retired read" on ffto_admin_internal.admin_retired_assets for select to authenticated
using (exists(select 1 from public.admin_users where user_id=(select auth.uid())));
drop policy if exists "T2 retired insert" on ffto_admin_internal.admin_retired_assets;
create policy "T2 retired insert" on ffto_admin_internal.admin_retired_assets for insert to authenticated
with check (exists(select 1 from public.admin_users where user_id=(select auth.uid())));

-- Defense in depth for legacy Storage callers. A referenced object cannot be deleted
-- directly even if an older UI still attempts it. Unknown buckets are not changed.
create or replace function public.admin_asset_referenced(p_bucket text,p_path text)
returns boolean language sql stable security invoker set search_path = '' as $$
 select case
 when not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then true
 when p_bucket='news-images' then exists(select 1 from public.news n where n.image_path=p_path or strpos(coalesce(n.image_url,''),'/storage/v1/object/public/news-images/'||p_path)>0 or jsonb_path_exists(n.content_blocks,'$.blocks[*].paths[*] ? (@ == $path)',jsonb_build_object('path',p_path)))
                       or exists(select 1 from public.news_photos n where n.image_path=p_path or strpos(coalesce(n.image_url,''),'/storage/v1/object/public/news-images/'||p_path)>0)
 when p_bucket='gallery-images' then exists(select 1 from public.gallery_photos g where g.image_path=p_path or strpos(coalesce(g.image_url,''),'/storage/v1/object/public/gallery-images/'||p_path)>0)
 when p_bucket='site-images' then exists(select 1 from public.home_content h where h.hero_image_path=p_path or strpos(coalesce(h.hero_image_url,''),'/storage/v1/object/public/site-images/'||p_path)>0)
 when p_bucket='partner-logos' then exists(select 1 from public.competition_partners p where p.logo_path=p_path)
 else true end
$$;
revoke all on function public.admin_asset_referenced(text,text) from public,anon,authenticated;
grant execute on function public.admin_asset_referenced(text,text) to authenticated;

drop policy if exists "T2 protect referenced admin media" on storage.objects;
create policy "T2 protect referenced admin media" on storage.objects as restrictive for delete to authenticated
using(bucket_id not in ('news-images','gallery-images','site-images','partner-logos')
 or not public.admin_asset_referenced(bucket_id,name));

create or replace function public.admin_retired_asset_candidates()
returns table(bucket text,path text,noted_at timestamptz,referenced boolean)
language sql security invoker set search_path = '' as $$
 select a.bucket,a.path,a.noted_at,public.admin_asset_referenced(a.bucket,a.path)
 from ffto_admin_internal.admin_retired_assets a
 where exists(select 1 from public.admin_users where user_id=(select auth.uid()))
 order by a.noted_at,a.bucket,a.path
$$;
revoke all on function public.admin_retired_asset_candidates() from public,anon,authenticated;
grant execute on function public.admin_retired_asset_candidates() to authenticated;

-- Server-side compare-and-set. The exact table and column allowlist is defined here,
-- not supplied as a SQL fragment. Existing triggers/constraints/RLS are retained.
create or replace function public.admin_revision_write(p_table text,p_id bigint,p_expected_updated_at timestamptz,p_fields jsonb,p_delete boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare allowed text[]; cols text; setters text; selectors text; row_id bigint; rev timestamptz; row_before jsonb; retired text[]:='{}'; retired_bucket text;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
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

-- Restrict accidental destructive actions in older admin clients, not only in the
-- T2 wrapper. The existing authenticated admin policies remain necessary.
drop policy if exists "T2 cannot delete published result" on public.competition_results;
create policy "T2 cannot delete published result" on public.competition_results as restrictive
for delete to authenticated using(not published);
-- Checking linked rows in a restrictive policy can recurse through a public
-- relation policy (event→partner links→event). Use an invoker BEFORE DELETE
-- check instead; the queries run under the admin RLS rights as separate statements.
create or replace function public.t2_guard_linked_delete() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if current_user in ('anon','authenticated') then
  if tg_table_name='competition_events' and
   (exists(select 1 from public.competition_results r where r.event_id=old.id)
    or exists(select 1 from public.gallery_albums g where g.event_id=old.id)
    or exists(select 1 from public.competition_event_partners p where p.event_id=old.id)) then
     raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409';
  elsif tg_table_name='news' and exists(select 1 from public.competition_results r where r.news_id=old.id) then
     raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409';
  elsif tg_table_name='gallery_albums' then
   if old.event_id is not null then raise exception 'DEPENDENCIES_PRESENT' using errcode='PT409';end if;
  end if;
 end if;
 return old;
end;
$$;
drop trigger if exists t2_guard_linked_event_delete on public.competition_events;
create trigger t2_guard_linked_event_delete before delete on public.competition_events for each row execute function public.t2_guard_linked_delete();
drop trigger if exists t2_guard_linked_news_delete on public.news;
create trigger t2_guard_linked_news_delete before delete on public.news for each row execute function public.t2_guard_linked_delete();
drop trigger if exists t2_guard_linked_album_delete on public.gallery_albums;
create trigger t2_guard_linked_album_delete before delete on public.gallery_albums for each row execute function public.t2_guard_linked_delete();

-- Versioned partner RPC: lock and verify before calling the already-atomic writer.
create or replace function public.admin_partner_write(p_id bigint,p_expected_updated_at timestamptz,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare rev timestamptz; row_id bigint; ids bigint[]; old_path text;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.admin_users where user_id=(select auth.uid())) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_id is not null then
  select updated_at,logo_path into rev,old_path from public.competition_partners where id=p_id for update;
  if not found or rev is distinct from p_expected_updated_at then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
 end if;
 select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(p_payload->'target_event_ids');
 row_id:=public.save_competition_partner(p_id,p_payload->>'partner_name',p_payload->>'partner_logo_path',
 p_payload->>'partner_website_url',(p_payload->>'partner_sort_order')::int,ids);
 select updated_at into rev from public.competition_partners where id=row_id;
 return jsonb_build_object('id',row_id,'updated_at',rev,'retired_bucket','partner-logos','retired_paths',case when old_path is not null and old_path is distinct from p_payload->>'partner_logo_path' then jsonb_build_array(old_path) else '[]'::jsonb end);
end;
$$;
revoke all on function public.admin_partner_write(bigint,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.admin_partner_write(bigint,timestamptz,jsonb) to authenticated;

-- Cover reorder must be one atomic transaction; never leave half the album reordered.
create or replace function public.admin_gallery_cover(p_album bigint,p_target bigint,p_expected jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actual jsonb;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.admin_users where user_id=(select auth.uid()))
  then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform 1 from public.gallery_albums where id=p_album for update;
 if not found then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
 perform 1 from public.gallery_photos where album_id=p_album order by id for update;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb)
 into actual from public.gallery_photos where album_id=p_album;
 if actual is distinct from (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'updated_at',x.updated_at) order by x.id),'[]'::jsonb) from jsonb_to_recordset(p_expected) x(id bigint,updated_at timestamptz)) or not exists(select 1 from public.gallery_photos where album_id=p_album and id=p_target)
  then raise exception 'REVISION_CHANGED' using errcode='PT409'; end if;
 update public.gallery_photos set sort_order=1 where album_id=p_album and sort_order=0 and id<>p_target;
 update public.gallery_photos set sort_order=0 where album_id=p_album and id=p_target;
 return jsonb_build_object('id',p_target);
end;
$$;
revoke all on function public.admin_gallery_cover(bigint,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.admin_gallery_cover(bigint,bigint,jsonb) to authenticated;

-- Read-only reconciliation when a user has changed the form after a lost response.
create or replace function public.admin_operation_receipt(p_request_id uuid,p_started_at timestamptz,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actor_id uuid:=(select auth.uid()); h text; prior ffto_admin_internal.admin_operation_receipts%rowtype;
begin
 if actor_id is null or not exists(select 1 from public.admin_users where user_id=actor_id)
  then raise exception 'Administrator access required' using errcode='42501';end if;
 h:=encode(sha256(convert_to(jsonb_build_object('operation',p_operation,'started',p_started_at,'payload',p_payload)::text,'UTF8')),'hex');
 select * into prior from ffto_admin_internal.admin_operation_receipts where actor=actor_id and request_id=p_request_id;
 if not found then return null;end if;
 if prior.digest<>h then raise exception 'OPERATION_PAYLOAD_CHANGED' using errcode='PT409';end if;
 return prior.result;
end;
$$;
revoke all on function public.admin_operation_receipt(uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.admin_operation_receipt(uuid,timestamptz,text,jsonb) to authenticated;

create or replace function public.save_admin_operation(p_request_id uuid,p_started_at timestamptz,p_operation text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare actor_id uuid := (select auth.uid()); h text; prior ffto_admin_internal.admin_operation_receipts%rowtype; r jsonb; ids bigint[]; result_id bigint;
begin
 if actor_id is null or not exists(select 1 from public.admin_users where user_id=actor_id) then
  raise exception 'Administrator access required' using errcode='42501';
 end if;
 if p_request_id is null or p_started_at is null or p_started_at < clock_timestamp()-interval '7 days'
  or p_started_at > clock_timestamp()+interval '5 minutes' or jsonb_typeof(p_payload) is distinct from 'object'
  or p_operation not in ('revision','news','partner','gallery_cover','result') then
   raise exception 'Invalid or expired operation; review before creating a new request' using errcode='22023';
 end if;
 h:=encode(sha256(convert_to(jsonb_build_object('operation',p_operation,'started',p_started_at,'payload',p_payload)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(actor_id::text||':'||p_request_id::text,0));
 select * into prior from ffto_admin_internal.admin_operation_receipts where actor=actor_id and request_id=p_request_id;
 if found then
   if prior.digest<>h then raise exception 'OPERATION_PAYLOAD_CHANGED' using errcode='PT409'; end if;
   return prior.result;
 end if;
 delete from ffto_admin_internal.admin_operation_receipts where actor=actor_id and created_at < clock_timestamp()-interval '8 days';
 if p_operation='revision' then
  r:=public.admin_revision_write(p_payload->>'table',(p_payload->>'id')::bigint,
    (p_payload->>'expected')::timestamptz,p_payload->'fields',coalesce((p_payload->>'delete')::boolean,false));
 elsif p_operation='gallery_cover' then
  r:=public.admin_gallery_cover((p_payload->>'album')::bigint,(p_payload->>'target')::bigint,p_payload->'expected');
 elsif p_operation='result' then
  -- Delegate all organizer, archive visibility and optimistic-lock checks to T1's
  -- guarded six-argument RPC. Never invoke the unchecked internal writer.
  if exists(select 1 from jsonb_object_keys(p_payload) k where k not in
      ('p_id','p_expected_updated_at','p_result','p_entries','p_removed_ids','p_scope_confirmation'))
     or jsonb_typeof(p_payload->'p_result') is distinct from 'object'
     or jsonb_typeof(p_payload->'p_entries') is distinct from 'array'
     or jsonb_typeof(p_payload->'p_removed_ids') is distinct from 'array'
     or (p_payload->>'p_id' is not null and p_payload->>'p_expected_updated_at' is null) then
    raise exception 'Invalid guarded result payload' using errcode='22023';
  end if;
  select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(p_payload->'p_removed_ids');
  result_id:=public.save_competition_result((p_payload->>'p_id')::bigint,(p_payload->>'p_expected_updated_at')::timestamptz,
     p_payload->'p_result',p_payload->'p_entries',ids,p_payload->>'p_scope_confirmation');
  r:=jsonb_build_object('id',result_id,'updated_at',(select updated_at from public.competition_results where id=result_id));
 elsif p_operation='partner' then
  r:=public.admin_partner_write((p_payload->>'id')::bigint,(p_payload->>'expected')::timestamptz,p_payload->'fields');
 else
  select coalesce(array_agg(value::bigint),'{}'::bigint[]) into ids from jsonb_array_elements_text(p_payload->'p_removed_ids');
  r:=public.save_news_article((p_payload->>'p_id')::bigint,(p_payload->>'p_expected_updated_at')::timestamptz,
    p_payload->'p_news',p_payload->'p_blocks',p_payload->'p_photos',ids,p_payload->>'p_cover_fit');
  r:=jsonb_set(r,'{updated_at}',to_jsonb((select updated_at from public.news where id=(r->>'id')::bigint)))||jsonb_build_object('retired_bucket','news-images');
 end if;
 if r->>'retired_bucket' is not null then
  insert into ffto_admin_internal.admin_retired_assets(bucket,path) select r->>'retired_bucket',value from jsonb_array_elements_text(coalesce(r->'retired_paths','[]'::jsonb)) where value is not null and btrim(value)<>'' on conflict do nothing;
 end if;
 insert into ffto_admin_internal.admin_operation_receipts(actor,request_id,digest,result) values(actor_id,p_request_id,h,r);
 return r;
end;
$$;
revoke all on function public.save_admin_operation(uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_admin_operation(uuid,timestamptz,text,jsonb) to authenticated;
-- News bucket listing is required only for verifying an ambiguous upload; no public list grant.
drop policy if exists "T2 admins verify news media" on storage.objects;
create policy "T2 admins verify news media" on storage.objects for select to authenticated
using(bucket_id='news-images' and exists(select 1 from public.admin_users where user_id=(select auth.uid())));
notify pgrst, 'reload schema';
commit;

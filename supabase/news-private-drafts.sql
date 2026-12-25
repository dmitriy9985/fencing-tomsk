-- A6: private account-bound draft versions. Disabled until explicit legal and deployment approval.
-- Does not write news/news_photos or upload anything; default gate false.
begin;
set local lock_timeout='3s';
create table ffto_admin_internal.news_draft_control(singleton boolean primary key check(singleton),enabled boolean not null default false);
insert into ffto_admin_internal.news_draft_control values(true,false);
create table ffto_admin_internal.news_draft_versions(
 actor uuid not null, draft_key text not null, revision bigint not null check(revision>0),request_id uuid not null,
 article_version timestamptz, snapshot jsonb not null,
 saved_at timestamptz not null default clock_timestamp(),
 primary key(actor,draft_key,revision),unique(actor,draft_key,request_id),
 check (draft_key ~ '^(new(@[1-9][0-9]{0,17})?|[1-9][0-9]{0,17})$'),
 check (jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=262144)
);
alter table ffto_admin_internal.news_draft_control enable row level security;
alter table ffto_admin_internal.news_draft_versions enable row level security;
revoke all on ffto_admin_internal.news_draft_control,ffto_admin_internal.news_draft_versions from public,anon,authenticated;
create function ffto_admin_internal.news_draft_actor(p_key text) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare a uuid := (select auth.uid());
begin
 if a is null or not exists(select 1 from public.admin_users where user_id=a) then raise insufficient_privilege using message='Нет доступа к черновикам.';end if;
 if not exists(select 1 from ffto_admin_internal.news_draft_control where singleton and enabled) then raise insufficient_privilege using message='Синхронизация черновиков отключена до согласования контура.';end if;
 if p_key is null or p_key !~ '^(new(@[1-9][0-9]{0,17})?|[1-9][0-9]{0,17})$' then raise invalid_parameter_value using message='Неверный ключ черновика.';end if;
 return a;
end $$;
revoke all on function ffto_admin_internal.news_draft_actor(text) from public,anon,authenticated;
create function public.news_draft_read(p_key text,p_revision bigint default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a uuid:=ffto_admin_internal.news_draft_actor(p_key); h bigint; v ffto_admin_internal.news_draft_versions%rowtype; histories jsonb;
begin
 select coalesce(max(revision),0) into h from ffto_admin_internal.news_draft_versions where actor=a and draft_key=p_key;
 select * into v from ffto_admin_internal.news_draft_versions where actor=a and draft_key=p_key and revision=coalesce(p_revision,h);
 select coalesce(jsonb_agg(jsonb_build_object('revision',x.revision,'saved_at',x.saved_at) order by x.revision desc),'[]'::jsonb) into histories
 from (select revision,saved_at from ffto_admin_internal.news_draft_versions where actor=a and draft_key=p_key order by revision desc limit 100) x;
 return jsonb_build_object('head',h,'revision',v.revision,'request_id',v.request_id,'article_version',v.article_version,'saved_at',v.saved_at,'snapshot',v.snapshot,'versions',histories);
end $$;
create function public.news_draft_save(p_key text,p_expected bigint,p_request uuid,p_article_version timestamptz,p_snapshot jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=ffto_admin_internal.news_draft_actor(p_key); h bigint; v ffto_admin_internal.news_draft_versions%rowtype;
begin
 if p_expected is null or p_expected<0 or p_request is null or p_snapshot is null or jsonb_typeof(p_snapshot)<>'object'
 or octet_length(p_snapshot::text)>262144 or p_snapshot::text ~* 'data:[^ ]*;base64,|blob:'
 or not (p_snapshot?'fields' and p_snapshot?'extra') or jsonb_typeof(p_snapshot->'fields')<>'array' or jsonb_typeof(p_snapshot->'extra')<>'object'
 or exists(select 1 from jsonb_object_keys(p_snapshot) k where k not in ('fields','extra','position')) then
 raise invalid_parameter_value using message='Черновик слишком большой или содержит неподдерживаемые данные.';end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'fields') f where jsonb_typeof(f)<>'array' or jsonb_array_length(f)<>2 or f->>0 not in ('news-title','news-date','news-summary','news-content','news-cover-fit','news-block-mode','news-published') or jsonb_typeof(f->1) not in ('string','boolean'))
 or exists(select 1 from jsonb_object_keys(p_snapshot->'extra') k where k not in ('blocks','crop','removed','coverPending','photos','protocolAcks')) then raise invalid_parameter_value using message='Черновик содержит несогласованные поля.';end if;
 if p_snapshot->'extra'?'photos' then
  if jsonb_typeof(p_snapshot->'extra'->'photos')<>'array' then raise invalid_parameter_value using message='Снимки должны быть только ссылками и подписями.';end if;
  if exists(select 1 from jsonb_array_elements(p_snapshot->'extra'->'photos') photo where jsonb_typeof(photo)<>'object' or exists(select 1 from jsonb_object_keys(photo) k where k not in ('kind','id','imagePath','caption','altText','unifiedHash'))) then raise invalid_parameter_value using message='Медиафайлы не принимаются в приватном черновике.';end if;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a::text||':'||p_key,0));
 select * into v from ffto_admin_internal.news_draft_versions where actor=a and draft_key=p_key and request_id=p_request;
 if found then
  if v.revision<>p_expected+1 or v.article_version is distinct from p_article_version or v.snapshot is distinct from p_snapshot then
   raise invalid_parameter_value using message='Ключ сохранения использован для другого черновика.';end if;
  return jsonb_build_object('revision',v.revision,'request_id',v.request_id,'saved_at',v.saved_at,'repeated',true);
 end if;
 select coalesce(max(revision),0) into h from ffto_admin_internal.news_draft_versions where actor=a and draft_key=p_key;
 if h<>p_expected then raise exception 'Версия черновика изменилась на другом устройстве.' using errcode='PT409';end if;
 insert into ffto_admin_internal.news_draft_versions(actor,draft_key,revision,request_id,article_version,snapshot) values(a,p_key,h+1,p_request,p_article_version,p_snapshot) returning * into v;
 return jsonb_build_object('revision',v.revision,'request_id',v.request_id,'saved_at',v.saved_at,'repeated',false);
end $$;
revoke all on function public.news_draft_read(text,bigint),public.news_draft_save(text,bigint,uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.news_draft_read(text,bigint),public.news_draft_save(text,bigint,uuid,timestamptz,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

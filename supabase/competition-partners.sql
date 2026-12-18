begin;

create table public.competition_partners (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) <= 150 and name ~ '[^[:space:]]'),
  logo_path text not null unique check (logo_path ~ '^[a-zA-Z0-9-]+/logos/[a-zA-Z0-9-]+\.(jpg|jpeg|png|webp)$'),
  website_url text check (char_length(website_url) <= 1000 and website_url ~* '^https://[^[:space:]]+$'),
  sort_order integer not null default 0 check (sort_order between 0 and 9999)
);

create table public.competition_event_partners (
  event_id bigint not null references public.competition_events(id) on delete cascade,
  partner_id bigint not null references public.competition_partners(id) on delete restrict,
  primary key (event_id, partner_id)
);

create index competition_event_partners_partner_idx
  on public.competition_event_partners (partner_id, event_id);

alter table public.competition_partners enable row level security;
alter table public.competition_event_partners enable row level security;

revoke all on public.competition_partners, public.competition_event_partners from public, anon, authenticated;
grant select on public.competition_partners, public.competition_event_partners to anon, authenticated;
grant insert, update, delete on public.competition_partners to authenticated;
grant insert, delete on public.competition_event_partners to authenticated;

create policy "Visitors see partners of published events"
on public.competition_event_partners for select to anon, authenticated
using (exists (
  select 1 from public.competition_events e where e.id = competition_event_partners.event_id and e.published
));

create policy "Visitors see partners linked to published events"
on public.competition_partners for select to anon, authenticated
using (exists (
  select 1 from public.competition_event_partners ep where ep.partner_id = competition_partners.id
));

create policy "Admins manage competition partners"
on public.competition_partners for all to authenticated
using (exists (select 1 from public.admin_users where user_id = (select auth.uid())))
with check (exists (select 1 from public.admin_users where user_id = (select auth.uid())));

create policy "Admins manage competition partner links"
on public.competition_event_partners for all to authenticated
using (exists (select 1 from public.admin_users where user_id = (select auth.uid())))
with check (exists (select 1 from public.admin_users where user_id = (select auth.uid())));

-- Lock the partner while saving its fields and event links in one transaction.
create function public.save_competition_partner(
  target_partner_id bigint,
  partner_name text,
  partner_logo_path text,
  partner_website_url text,
  partner_sort_order integer,
  target_event_ids bigint[]
) returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved_id bigint;
begin
  if not exists (select 1 from public.admin_users where user_id = (select auth.uid())) then
    raise exception 'Administrator access is required' using errcode = '42501';
  end if;
  if target_event_ids is null or array_position(target_event_ids, null) is not null then
    raise exception 'Invalid event selection' using errcode = '22023';
  end if;

  if target_partner_id is null then
    insert into public.competition_partners (name, logo_path, website_url, sort_order)
    values (partner_name, partner_logo_path, partner_website_url, partner_sort_order)
    returning id into saved_id;
  else
    update public.competition_partners
    set name = partner_name, logo_path = partner_logo_path, website_url = partner_website_url,
        sort_order = partner_sort_order
    where id = target_partner_id
    returning id into saved_id;
    if not found then
      raise exception 'Competition partner was not found' using errcode = 'P0002';
    end if;
  end if;

  delete from public.competition_event_partners
  where partner_id = saved_id and not (event_id = any(target_event_ids));
  insert into public.competition_event_partners (event_id, partner_id)
  select event_id, saved_id from unnest(target_event_ids) as events(event_id)
  on conflict do nothing;
  return saved_id;
end;
$$;

revoke all on function public.save_competition_partner(bigint, text, text, text, integer, bigint[])
from public, anon, authenticated;
grant execute on function public.save_competition_partner(bigint, text, text, text, integer, bigint[])
to authenticated;

-- Partner logos are public media. Only admins can upload or manage objects.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-logos', 'partner-logos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create policy "Admins manage partner logos"
on storage.objects for all to authenticated
using (
  bucket_id = 'partner-logos'
  and exists (select 1 from public.admin_users where user_id = (select auth.uid()))
)
with check (
  bucket_id = 'partner-logos'
  and exists (select 1 from public.admin_users where user_id = (select auth.uid()))
);

commit;

-- The existing album policies continue to govern access.
alter table public.gallery_albums
  add column event_id bigint references public.competition_events(id) on delete set null;

create index gallery_albums_event_id_idx on public.gallery_albums(event_id);

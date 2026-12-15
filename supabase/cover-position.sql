-- Optional positions in percentages. NULL preserves the existing presentation.
begin;
set local lock_timeout = '3s';

alter table public.news add column cover_position smallint[],
  add constraint news_cover_position_valid check (cover_position is null or (
    array_ndims(cover_position) = 1 and array_lower(cover_position, 1) = 1
    and cardinality(cover_position) = 2
    and cover_position[1] is not null and cover_position[1] between 0 and 100
    and cover_position[2] is not null and cover_position[2] between 0 and 100
  ));

alter table public.gallery_photos add column cover_position smallint[],
  add constraint gallery_photos_cover_position_valid check (cover_position is null or (
    array_ndims(cover_position) = 1 and array_lower(cover_position, 1) = 1
    and cardinality(cover_position) = 2
    and cover_position[1] is not null and cover_position[1] between 0 and 100
    and cover_position[2] is not null and cover_position[2] between 0 and 100
  ));

notify pgrst, 'reload schema';
commit;

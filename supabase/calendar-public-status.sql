-- Local release candidate. Metadata only; keep every row, policy and permission.
begin;
alter table public.competition_events
  add column if not exists status_override text
    check (status_override in ('postponed', 'cancelled')),
  add column if not exists eligibility_note text
    check (eligibility_note is null or (char_length(eligibility_note) <= 500 and btrim(eligibility_note) <> ''));
notify pgrst, 'reload schema';
commit;

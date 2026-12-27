-- ============================================================
-- Shortage notes: what the team says is missing or running out.
--
-- Anyone who works at the location can leave a note and read the open
-- ones. A note is removed by an admin once it is sorted out, or by the
-- person who wrote it. Removing it deletes the row: there is no history.
--
-- Purely additive: one table. Nothing the till uses is touched.
-- ============================================================

create table public.shortages (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null default public.get_current_location_id()
    references public.locations(id) on delete cascade,
  item text not null check (btrim(item) <> '' and length(item) <= 120),
  -- true = there is none left, false = still some, running low.
  is_out boolean not null,
  created_by uuid default auth.uid() references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index shortages_location_id_idx on public.shortages (location_id, created_at desc);
create index shortages_created_by_idx on public.shortages (created_by);

alter table public.shortages enable row level security;

-- Who, where and when are filled in by the database, never by the device.
revoke all on table public.shortages from public, anon, authenticated;
grant select, delete, insert (item, is_out) on public.shortages to authenticated;

create policy shortages_select on public.shortages
  for select to authenticated
  using (location_id = (select public.get_current_location_id()));

create policy shortages_insert on public.shortages
  for insert to authenticated
  with check (location_id = (select public.get_current_location_id()) and created_by = (select auth.uid()));

create policy shortages_delete on public.shortages
  for delete to authenticated
  using (location_id = (select public.get_current_location_id())
    and (created_by = (select auth.uid()) or (select public.is_admin())));

-- To go back (loses the open notes):
--   drop table public.shortages;

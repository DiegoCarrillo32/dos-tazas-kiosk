-- ============================================================
-- Team area (/staff): shortage notes, opening/closing checklist, recipes
-- without costs, and days off.
--
-- Additive: four tables, one nullable column on payroll_employees and five
-- functions. Nothing the till sells with is touched.
--
-- What a staff account can't get from here: ingredient prices or costs
-- (ingredients and recipe_items stay admin-only; staff_recipes() returns
-- names and quantities), salaries, and other people's days off.
-- ============================================================

-- ─── Shortage notes ────────────────────────────────────────────────
-- Anyone at the location leaves a note and reads the open ones. An admin
-- removes it once sorted out, or the person who wrote it. No history.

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


-- ─── Opening and closing checklist ─────────────────────────────────

-- Today at the current location.
create or replace function public.current_business_date()
returns date
language sql stable security definer set search_path = public
as $$
  select (now() at time zone coalesce(
    (select timezone from public.location_settings where location_id = public.get_current_location_id()),
    'America/Costa_Rica'))::date;
$$;
revoke execute on function public.current_business_date() from public, anon;
grant execute on function public.current_business_date() to authenticated;

create table public.checklist_tasks (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null default public.get_current_location_id()
    references public.locations(id) on delete cascade,
  list text not null check (list in ('open', 'close')),
  name text not null check (btrim(name) <> '' and length(name) <= 160),
  created_at timestamptz not null default clock_timestamp()
);
create index checklist_tasks_location_id_idx on public.checklist_tasks (location_id, created_at);

-- One row = that task was done that day.
create table public.checklist_done (
  task_id uuid not null references public.checklist_tasks(id) on delete cascade,
  date date not null default public.current_business_date(),
  done_by uuid default auth.uid() references public.user_profiles(id) on delete set null,
  done_at timestamptz not null default now(),
  primary key (task_id, date)
);
create index checklist_done_done_by_idx on public.checklist_done (done_by);

alter table public.checklist_tasks enable row level security;
alter table public.checklist_done enable row level security;
revoke all on table public.checklist_tasks, public.checklist_done from public, anon, authenticated;
grant select, delete, insert (list, name), update (list, name) on public.checklist_tasks to authenticated;
-- The date, the person and the hour are the database's.
grant select, delete, insert (task_id) on public.checklist_done to authenticated;

create policy checklist_tasks_select on public.checklist_tasks for select to authenticated
  using (location_id = (select public.get_current_location_id()));
create policy checklist_tasks_insert on public.checklist_tasks for insert to authenticated
  with check (location_id = (select public.get_current_location_id()) and (select public.is_admin()));
create policy checklist_tasks_update on public.checklist_tasks for update to authenticated
  using (location_id = (select public.get_current_location_id()) and (select public.is_admin()))
  with check (location_id = (select public.get_current_location_id()) and (select public.is_admin()));
create policy checklist_tasks_delete on public.checklist_tasks for delete to authenticated
  using (location_id = (select public.get_current_location_id()) and (select public.is_admin()));

-- checklist_tasks' own policy limits the subquery to this location.
create policy checklist_done_select on public.checklist_done for select to authenticated
  using (task_id in (select id from public.checklist_tasks));
create policy checklist_done_insert on public.checklist_done for insert to authenticated
  with check (task_id in (select id from public.checklist_tasks) and done_by = (select auth.uid()));
-- A mistaken tick is taken back the same day, by whoever made it or an admin.
create policy checklist_done_delete on public.checklist_done for delete to authenticated
  using (task_id in (select id from public.checklist_tasks)
    and date = (select public.current_business_date())
    and (done_by = (select auth.uid()) or (select public.is_admin())));

-- A first list to edit from the admin.
insert into public.checklist_tasks (location_id, list, name)
select l.id, x.list, x.name
  from public.locations l
  cross join lateral (values
    (1, 'open', 'Encender la máquina de espresso'),
    (2, 'open', 'Calibrar la molienda y probar un espresso'),
    (3, 'open', 'Revisar qué falta y anotarlo en Faltantes'),
    (4, 'close', 'Limpiar la máquina con Cafiza (2 o 3 veces por semana)'),
    (5, 'close', 'Limpiar con Rinza (cada día que se espuma leche)'),
    (6, 'close', 'Limpiar mesas, barra y piso'),
    (7, 'close', 'Cerrar el turno en Caja')
  ) as x(n, list, name)
 where l.archived_at is null
 order by l.id, x.n;


-- ─── Recipes for the team: quantities, never costs ─────────────────

create or replace function public.staff_recipes()
returns table (menu_item_id uuid, product text, category text, ingredient text, quantity numeric, unit text, is_estimate boolean)
language sql stable security definer set search_path = public
as $$
  select m.id, m.name, c.name, i.name, r.quantity, i.unit, r.is_estimate
    from public.recipe_items r
    join public.menu_items m on m.id = r.menu_item_id
    join public.ingredients i on i.id = r.ingredient_id
    left join public.categories c on c.id = m.category_id
   where m.location_id = public.get_current_location_id()
     and m.is_active and m.archived_at is null
   -- What goes in the drink or plate first, cups and lids after.
   order by m.name, m.id, i.unit = 'unidad', i.name;
$$;
revoke execute on function public.staff_recipes() from public, anon;
grant execute on function public.staff_recipes() to authenticated;


-- ─── Days off ──────────────────────────────────────────────────────

-- The POS account of a payroll employee. NULL = has none, or not linked yet.
alter table public.payroll_employees
  add column user_id uuid references public.user_profiles(id) on delete set null;
create unique index payroll_employees_user_id_idx on public.payroll_employees (user_id, location_id);

-- A request waits here. Approving it moves it to payroll_time_off.
create table public.time_off_requests (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null default public.get_current_location_id()
    references public.locations(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.user_profiles(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  note text check (length(note) <= 300),
  rejected boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index time_off_requests_location_id_idx on public.time_off_requests (location_id);
create index time_off_requests_user_id_idx on public.time_off_requests (user_id);

alter table public.time_off_requests enable row level security;
revoke all on table public.time_off_requests from public, anon, authenticated;
grant select, delete, insert (start_date, end_date, note), update (rejected) on public.time_off_requests to authenticated;

-- The rest of payroll's rule: the till runs on the admin account, so reading
-- other people's requests also takes the password (can_manage_payroll, 00041).
create policy time_off_requests_select on public.time_off_requests for select to authenticated
  using (location_id = (select public.get_current_location_id())
    and (user_id = (select auth.uid()) or (select public.can_manage_payroll())));
create policy time_off_requests_insert on public.time_off_requests for insert to authenticated
  with check (location_id = (select public.get_current_location_id()) and user_id = (select auth.uid()));
create policy time_off_requests_delete on public.time_off_requests for delete to authenticated
  using (location_id = (select public.get_current_location_id()) and user_id = (select auth.uid()));
create policy time_off_requests_update on public.time_off_requests for update to authenticated
  using (location_id = (select public.get_current_location_id()) and (select public.can_manage_payroll()))
  with check (location_id = (select public.get_current_location_id()) and (select public.can_manage_payroll()));

-- The caller's own days off in payroll. No notes: those are the admin's.
create or replace function public.my_time_off()
returns table (id uuid, type text, start_date date, end_date date, days numeric)
language sql stable security definer set search_path = public
as $$
  select o.id, o.type, o.start_date, o.end_date, o.days
    from public.payroll_time_off o
    join public.payroll_employees e on e.id = o.employee_id
   where e.user_id = auth.uid() and e.location_id = public.get_current_location_id()
   order by o.start_date desc;
$$;
revoke execute on function public.my_time_off() from public, anon;
grant execute on function public.my_time_off() to authenticated;

-- How many wait for an answer: the only part an unlocked admin screen shows.
create or replace function public.pending_time_off_requests()
returns integer
language sql stable security definer set search_path = public
as $$
  select case when public.is_admin() then
    (select count(*)::int from public.time_off_requests
      where location_id = public.get_current_location_id() and not rejected)
  else 0 end;
$$;
revoke execute on function public.pending_time_off_requests() from public, anon;
grant execute on function public.pending_time_off_requests() to authenticated;

-- Both steps together, so a request is never both waiting and granted.
create or replace function public.approve_time_off_request(
  p_request_id uuid, p_type text, p_start date, p_end date, p_days numeric, p_notes text
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_employee uuid;
begin
  if not public.can_manage_payroll() then
    raise exception 'Not permitted' using errcode = '42501';
  end if;

  delete from public.time_off_requests r
   using public.payroll_employees e
   where r.id = p_request_id and not r.rejected
     and r.location_id = public.get_current_location_id()
     and e.user_id = r.user_id and e.location_id = r.location_id
  returning e.id into v_employee;
  if v_employee is null then raise exception 'request_not_available'; end if;

  insert into public.payroll_time_off (employee_id, type, start_date, end_date, days, notes)
  values (v_employee, p_type, p_start, p_end, p_days, p_notes);
end;
$$;
revoke execute on function public.approve_time_off_request(uuid, text, date, date, numeric, text) from public, anon;
grant execute on function public.approve_time_off_request(uuid, text, date, date, numeric, text) to authenticated;

-- To go back (loses notes, checklist and unanswered requests; granted days
-- off stay in payroll):
--   drop function public.approve_time_off_request(uuid, text, date, date, numeric, text);
--   drop function public.pending_time_off_requests();
--   drop function public.my_time_off();
--   drop function public.staff_recipes();
--   drop table public.time_off_requests, public.checklist_done, public.checklist_tasks, public.shortages;
--   drop function public.current_business_date();
--   alter table public.payroll_employees drop column user_id;

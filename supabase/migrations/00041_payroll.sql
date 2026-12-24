-- ============================================================
-- Payroll (planilla): employees, days off, legal rates and pay runs.
--
-- Purely additive: five new tables and two functions. Nothing the till
-- uses is touched. It records and calculates; it does not pay anyone or
-- file with the CCSS.
--
-- Who can read it: being an admin is not enough. The shop's tablet runs
-- the till on the admin account, so `is_admin()` alone would show salaries
-- to whoever is at the counter. can_manage_payroll() also requires that
-- the session typed its password in the last 30 minutes, read from the
-- signed `amr` claim Supabase Auth puts in the JWT (a token refresh does
-- not renew it). The app opens a separate in-memory session for this
-- (lib/payrollQueries.ts); the till's own session stops qualifying half an
-- hour after signing in.
-- ============================================================

create or replace function public.can_manage_payroll()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() and exists (
    select 1
      from jsonb_array_elements(
        case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end
      ) a
     where a ->> 'method' = 'password'
       and to_timestamp((a ->> 'timestamp')::double precision) > now() - interval '30 minutes'
  );
$$;

revoke all on function public.can_manage_payroll() from public, anon;
grant execute on function public.can_manage_payroll() to authenticated, service_role;

-- ─── Tables ────────────────────────────────────────────────────────

create table public.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id),
  name text not null check (btrim(name) <> ''),
  position text,
  start_date date not null,
  -- Last day worked. NULL = still works here.
  end_date date,
  monthly_salary numeric(12, 2) not null check (monthly_salary > 0),
  -- Income tax credits.
  children smallint not null default 0 check (children >= 0),
  spouse_credit boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index payroll_employees_location_id_idx on public.payroll_employees (location_id);

create table public.payroll_time_off (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.payroll_employees(id) on delete cascade,
  type text not null check (type in ('vacation', 'paid_leave', 'unpaid_leave', 'sick_ccss', 'sick_ins')),
  start_date date not null,
  end_date date not null,
  -- Working days (Mon-Sat, holidays out). For vacation, what leaves the balance.
  days numeric(5, 2) not null check (days >= 0),
  notes text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index payroll_time_off_employee_id_idx on public.payroll_time_off (employee_id, start_date);

-- National rates, so not per location. A change is a new row with its own
-- start date; each pay run also keeps a copy of the row it used.
create table public.payroll_rates (
  id uuid primary key default gen_random_uuid(),
  valid_from date not null unique,
  employee_pct numeric(6, 3) not null check (employee_pct between 0 and 100),
  employer_pct numeric(6, 3) not null check (employer_pct between 0 and 100),
  -- Work-risk policy (INS). Depends on the shop's own policy; 0 = not entered.
  ins_pct numeric(6, 3) not null default 0 check (ins_pct between 0 and 100),
  -- Monthly: [{"over": 918000, "pct": 10}, ...] = pct on the part above `over`.
  tax_brackets jsonb not null check (jsonb_typeof(tax_brackets) = 'array'),
  child_credit numeric(12, 2) not null default 0 check (child_credit >= 0),
  spouse_credit numeric(12, 2) not null default 0 check (spouse_credit >= 0),
  created_at timestamptz not null default now()
);

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id),
  period_start date not null,
  period_end date not null,
  -- Copy of the payroll_rates row used.
  rates jsonb not null,
  -- NULL = saved but not marked as paid yet.
  paid_on date,
  created_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (location_id, period_start),
  check (period_end >= period_start)
);
create index payroll_runs_created_by_idx on public.payroll_runs (created_by);

-- One employee in one run, frozen: later salary or rate changes never move it.
create table public.payroll_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs(id) on delete cascade,
  -- No cascade: an employee with pay runs is ended, not deleted.
  employee_id uuid not null references public.payroll_employees(id),
  employee_name text not null,
  monthly_salary numeric(12, 2) not null,
  paid_days numeric(5, 2) not null,
  base_pay numeric(12, 2) not null,
  overtime_hours numeric(6, 2) not null default 0 check (overtime_hours >= 0),
  overtime_pay numeric(12, 2) not null default 0,
  holiday_days numeric(5, 2) not null default 0 check (holiday_days >= 0),
  holiday_pay numeric(12, 2) not null default 0,
  other_income numeric(12, 2) not null default 0 check (other_income >= 0),
  other_income_note text,
  -- What the CCSS, the income tax and the aguinaldo are calculated on.
  gross numeric(12, 2) not null check (gross >= 0),
  -- Employer's share of a sick leave. Not salary: no CCSS, tax or aguinaldo.
  subsidy numeric(12, 2) not null default 0 check (subsidy >= 0),
  ccss numeric(12, 2) not null check (ccss >= 0),
  -- Can be negative: the second half of a month returns what the first over-withheld.
  income_tax numeric(12, 2) not null,
  other_deductions numeric(12, 2) not null default 0 check (other_deductions >= 0),
  other_deductions_note text,
  net numeric(12, 2) not null check (net >= 0),
  employer_charges numeric(12, 2) not null,
  ins numeric(12, 2) not null,
  aguinaldo numeric(12, 2) not null,
  unique (run_id, employee_id),
  check (gross = base_pay + overtime_pay + holiday_pay + other_income),
  check (net = gross + subsidy - ccss - income_tax - other_deductions)
);
create index payroll_run_lines_employee_id_idx on public.payroll_run_lines (employee_id);

-- ─── Access ────────────────────────────────────────────────────────

alter table public.payroll_employees enable row level security;
alter table public.payroll_time_off enable row level security;
alter table public.payroll_rates enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_run_lines enable row level security;

revoke all on public.payroll_employees, public.payroll_time_off, public.payroll_rates,
  public.payroll_runs, public.payroll_run_lines from anon, authenticated;
grant select, insert, update, delete on public.payroll_employees, public.payroll_time_off,
  public.payroll_rates to authenticated;
-- A saved run is only marked as paid or deleted; it is written by the RPC below.
grant select, delete, update (paid_on) on public.payroll_runs to authenticated;
grant select on public.payroll_run_lines to authenticated;

create policy payroll_employees_admin on public.payroll_employees for all to authenticated
  using ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id()))
  with check ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id()));

create policy payroll_time_off_admin on public.payroll_time_off for all to authenticated
  using ((select public.can_manage_payroll()) and employee_id in
    (select id from public.payroll_employees where location_id = public.get_current_location_id()))
  with check ((select public.can_manage_payroll()) and employee_id in
    (select id from public.payroll_employees where location_id = public.get_current_location_id()));

create policy payroll_rates_admin on public.payroll_rates for all to authenticated
  using ((select public.can_manage_payroll()))
  with check ((select public.can_manage_payroll()));

create policy payroll_runs_select_admin on public.payroll_runs for select to authenticated
  using ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id()));
create policy payroll_runs_update_admin on public.payroll_runs for update to authenticated
  using ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id()))
  with check ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id()));
create policy payroll_runs_delete_admin on public.payroll_runs for delete to authenticated
  using ((select public.can_manage_payroll()) and location_id = (select public.get_current_location_id())
    and paid_on is null);

create policy payroll_run_lines_select_admin on public.payroll_run_lines for select to authenticated
  using ((select public.can_manage_payroll()) and run_id in
    (select id from public.payroll_runs where location_id = public.get_current_location_id()));

-- ─── Save a run and its lines together ─────────────────────────────

create or replace function public.create_payroll_run(
  p_period_start date,
  p_period_end date,
  p_rates jsonb,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_location uuid := public.get_current_location_id();
  v_run uuid;
begin
  if not public.can_manage_payroll() then
    raise exception 'Not permitted' using errcode = '42501';
  end if;
  if coalesce(jsonb_array_length(p_lines), 0) = 0 then
    raise exception 'empty_run';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('payroll:' || v_location::text, 0));

  if exists (select 1 from public.payroll_runs
              where location_id = v_location
                and period_start <= p_period_end and period_end >= p_period_start) then
    raise exception 'period_overlap';
  end if;
  -- The second half of a month settles the month's income tax, so the first
  -- half cannot be added after it.
  if exists (select 1 from public.payroll_runs
              where location_id = v_location and period_start > p_period_end
                and date_trunc('month', period_start) = date_trunc('month', p_period_end)) then
    raise exception 'later_run_exists';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(employee_id uuid)
              where not exists (select 1 from public.payroll_employees e
                                 where e.id = x.employee_id and e.location_id = v_location)) then
    raise exception 'unknown_employee';
  end if;

  insert into public.payroll_runs (location_id, period_start, period_end, rates, created_by)
  values (v_location, p_period_start, p_period_end, p_rates, auth.uid())
  returning id into v_run;

  insert into public.payroll_run_lines (
    run_id, employee_id, employee_name, monthly_salary, paid_days, base_pay,
    overtime_hours, overtime_pay, holiday_days, holiday_pay, other_income, other_income_note,
    gross, subsidy, ccss, income_tax, other_deductions, other_deductions_note, net,
    employer_charges, ins, aguinaldo)
  select v_run, x.employee_id, x.employee_name, x.monthly_salary, x.paid_days, x.base_pay,
    x.overtime_hours, x.overtime_pay, x.holiday_days, x.holiday_pay, x.other_income, x.other_income_note,
    x.gross, x.subsidy, x.ccss, x.income_tax, x.other_deductions, x.other_deductions_note, x.net,
    x.employer_charges, x.ins, x.aguinaldo
  from jsonb_to_recordset(p_lines) as x(
    employee_id uuid, employee_name text, monthly_salary numeric, paid_days numeric, base_pay numeric,
    overtime_hours numeric, overtime_pay numeric, holiday_days numeric, holiday_pay numeric,
    other_income numeric, other_income_note text, gross numeric, subsidy numeric, ccss numeric,
    income_tax numeric, other_deductions numeric, other_deductions_note text, net numeric,
    employer_charges numeric, ins numeric, aguinaldo numeric);

  return v_run;
end;
$$;

revoke all on function public.create_payroll_run(date, date, jsonb, jsonb) from public, anon;
grant execute on function public.create_payroll_run(date, date, jsonb, jsonb) to authenticated, service_role;

-- ─── Legal rates ───────────────────────────────────────────────────
-- CCSS 10.83% worker / 26.83% employer: in force from 2026-01-01 to 2028-12-31.
-- Income tax: 2026 brackets (La Gaceta 229, 2025-12-05); 2027 brackets (Decreto 46032-H).

insert into public.payroll_rates (valid_from, employee_pct, employer_pct, tax_brackets, child_credit, spouse_credit) values
  ('2026-01-01', 10.83, 26.83,
   '[{"over":918000,"pct":10},{"over":1347000,"pct":15},{"over":2364000,"pct":20},{"over":4727000,"pct":25}]', 1710, 2590),
  ('2027-01-01', 10.83, 26.83,
   '[{"over":923000,"pct":10},{"over":1354000,"pct":15},{"over":2377000,"pct":20},{"over":4753000,"pct":25}]', 1720, 2600);

-- Rollback (loses whatever payroll was entered):
--   drop table public.payroll_run_lines, public.payroll_runs, public.payroll_rates,
--     public.payroll_time_off, public.payroll_employees;
--   drop function public.create_payroll_run(date, date, jsonb, jsonb);
--   drop function public.can_manage_payroll();

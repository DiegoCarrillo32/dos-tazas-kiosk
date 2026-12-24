-- ============================================================
-- Staff invitations by link
--
-- An admin invites a person (name, email, role) and gets a link to send
-- them. The person opens it and chooses their own password; only then does
-- the account get access to the location.
--
-- Purely additive: one table and three functions. provision_staff_member
-- stays, for devices still running the previous version of the admin.
--
-- What protects the link:
--   * the token is random (244 bits) and only its SHA-256 is stored, so
--     neither the database nor the admin list can give the link back;
--   * it works once, for 7 days, and only for the invited email;
--   * a new invitation for the same email kills the previous link.
--
-- Signing up is still open in Supabase Auth, as it was: a login made
-- without an invitation has no profile and no membership, so every policy
-- and function in this database treats it as nobody.
-- ============================================================

create table public.staff_invitations (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  first_name text not null check (btrim(first_name) <> ''),
  last_name text,
  role text not null check (role in ('admin', 'staff')),
  token_hash bytea not null unique,
  created_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references public.user_profiles(id) on delete set null
);
-- One live link per person and location.
create unique index staff_invitations_pending_idx
  on public.staff_invitations (location_id, email) where accepted_at is null;
create index staff_invitations_created_by_idx on public.staff_invitations (created_by);
create index staff_invitations_accepted_by_idx on public.staff_invitations (accepted_by);

alter table public.staff_invitations enable row level security;

-- Admins can list and cancel. Creating and accepting go through the
-- functions below, and token_hash is not readable by anyone.
revoke all on table public.staff_invitations from public, anon, authenticated;
grant select (id, location_id, email, first_name, last_name, role, created_at, expires_at, accepted_at)
  on public.staff_invitations to authenticated;
grant delete on public.staff_invitations to authenticated;

create policy staff_invitations_select_admin on public.staff_invitations
  for select to authenticated
  using (location_id = public.get_current_location_id() and public.is_admin());

create policy staff_invitations_delete_admin on public.staff_invitations
  for delete to authenticated
  using (location_id = public.get_current_location_id() and public.is_admin() and accepted_at is null);


-- ── Create: admin only. Returns the token, the only time it is visible. ──
create or replace function public.create_staff_invitation(
  p_email text, p_first_name text, p_last_name text, p_role text
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_loc uuid := public.get_current_location_id();
  v_email text := lower(btrim(p_email));
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not public.is_admin() then raise exception 'Not permitted'; end if;

  if exists (select 1 from auth.users u join public.user_profiles p on p.id = u.id
              where lower(u.email) = v_email) then
    raise exception 'account_exists';
  end if;

  delete from public.staff_invitations
    where location_id = v_loc and email = v_email and accepted_at is null;

  insert into public.staff_invitations (location_id, email, first_name, last_name, role, token_hash, created_by)
    values (v_loc, v_email, btrim(p_first_name), nullif(btrim(p_last_name), ''), p_role,
            sha256(convert_to(v_token, 'UTF8')), auth.uid());

  return v_token;
end;
$function$;


-- ── Look at an invitation: anyone holding the link, before signing up. ──
-- NULL for a link that is wrong, used, expired or cancelled: the page says
-- the same thing for all four.
create or replace function public.get_staff_invitation(p_token text)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object('first_name', i.first_name, 'email', i.email, 'location', l.name)
    from public.staff_invitations i
    join public.locations l on l.id = i.location_id
   where i.token_hash = sha256(convert_to(p_token, 'UTF8'))
     and i.accepted_at is null and i.expires_at > now() and l.archived_at is null;
$function$;


-- ── Accept: the new account itself, right after choosing its password. ──
create or replace function public.accept_staff_invitation(p_token text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_inv public.staff_invitations;
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;

  -- Locked, so two devices opening the same link can't both use it.
  select * into v_inv from public.staff_invitations
    where token_hash = sha256(convert_to(p_token, 'UTF8')) for update;

  -- Accepted already by this same account: the first answer got lost on the
  -- way back and the person tapped again.
  if v_inv.accepted_by = v_uid then return; end if;

  if v_inv.id is null or v_inv.accepted_at is not null or v_inv.expires_at <= now()
     or exists (select 1 from public.locations where id = v_inv.location_id and archived_at is not null)
     or not exists (select 1 from auth.users where id = v_uid and lower(email) = v_inv.email) then
    raise exception 'invitation_invalid';
  end if;
  if exists (select 1 from public.user_profiles where id = v_uid) then
    raise exception 'account_exists';
  end if;

  -- active_location_id goes last: its foreign key needs the membership (00029).
  insert into public.user_profiles (id, location_id, role, first_name, last_name)
    values (v_uid, v_inv.location_id, v_inv.role, v_inv.first_name, v_inv.last_name);
  insert into public.location_members (user_id, location_id, role)
    values (v_uid, v_inv.location_id, v_inv.role);
  update public.user_profiles set active_location_id = v_inv.location_id where id = v_uid;

  update public.staff_invitations set accepted_at = now(), accepted_by = v_uid where id = v_inv.id;
end;
$function$;


revoke execute on function public.create_staff_invitation(text, text, text, text) from public, anon;
revoke execute on function public.get_staff_invitation(text) from public;
revoke execute on function public.accept_staff_invitation(text) from public, anon;
grant execute on function public.create_staff_invitation(text, text, text, text) to authenticated;
grant execute on function public.get_staff_invitation(text) to anon, authenticated;
grant execute on function public.accept_staff_invitation(text) to authenticated;

-- To go back (accounts already created stay as they are):
--   drop function public.create_staff_invitation(text, text, text, text);
--   drop function public.get_staff_invitation(text);
--   drop function public.accept_staff_invitation(text);
--   drop table public.staff_invitations;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table public.profiles (
  id uuid primary key references auth.users on delete restrict,
  display_name text not null check (char_length(trim(display_name)) between 2 and 60),
  created_at timestamptz not null default now()
);

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  time_zone text not null default 'Asia/Kolkata',
  verification_mode text not null default 'majority' check (verification_mode in ('majority', 'single')),
  replacement_minutes integer not null default 30 check (replacement_minutes between 5 and 1440),
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households,
  user_id uuid not null references public.profiles,
  role text not null default 'member' check (role in ('admin', 'member')),
  active boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create unique index one_active_household on public.household_members (user_id) where active;

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  token_hash bytea not null unique,
  created_by uuid not null,
  redeemed_by uuid,
  expires_at timestamptz not null default (now() + interval '7 days'),
  redeemed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (household_id, created_by) references public.household_members,
  foreign key (household_id, redeemed_by) references public.household_members
);

create table public.household_activity (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  actor_id uuid,
  event_type text not null,
  record_id uuid not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (household_id, actor_id) references public.household_members
);
create index activity_household_date on public.household_activity (household_id, created_at desc, id desc);

create function private.profile_from_auth()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, case when char_length(trim(new.raw_user_meta_data ->> 'display_name')) between 2 and 60
    then trim(new.raw_user_meta_data ->> 'display_name') else 'Roommate' end);
  return new;
end;
$$;
revoke all on function private.profile_from_auth() from public;
create trigger create_roommate_profile after insert on auth.users
for each row execute function private.profile_from_auth();

insert into public.profiles (id, display_name)
select id, case when char_length(trim(raw_user_meta_data ->> 'display_name')) between 2 and 60
  then trim(raw_user_meta_data ->> 'display_name') else 'Roommate' end
from auth.users on conflict (id) do nothing;

create function private.is_household_member(target uuid, admin_only boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members
    where household_id = target and user_id = auth.uid() and active
      and (not admin_only or role = 'admin'));
$$;

create function private.can_read_profile(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select target = auth.uid() or exists (
    select 1 from public.household_members viewer
    join public.household_members target_member using (household_id)
    where viewer.user_id = auth.uid() and viewer.active and target_member.user_id = target
  );
$$;
revoke all on function private.is_household_member(uuid, boolean), private.can_read_profile(uuid) from public;
grant execute on function private.is_household_member(uuid, boolean), private.can_read_profile(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invitations enable row level security;
alter table public.household_activity enable row level security;

revoke all on public.profiles, public.households, public.household_members,
  public.household_invitations, public.household_activity from anon, authenticated;
grant select on public.profiles, public.households, public.household_members, public.household_activity to authenticated;
grant update (display_name) on public.profiles to authenticated;

create policy profiles_read on public.profiles for select to authenticated using (private.can_read_profile(id));
create policy profile_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy households_read on public.households for select to authenticated using (private.is_household_member(id));
create policy members_read on public.household_members for select to authenticated using (private.is_household_member(household_id));
create policy activity_read on public.household_activity for select to authenticated using (private.is_household_member(household_id));

create function public.create_household(household_name text, household_zone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); created_household uuid;
begin
  if actor is null then raise exception 'Sign in to create a household' using errcode = '42501'; end if;
  perform 1 from public.profiles where id = actor for update;
  if exists (select 1 from public.household_members where user_id = actor and active) then
    raise exception 'You already belong to a household';
  end if;
  if not exists (select 1 from pg_timezone_names where name = household_zone) then
    raise exception 'Choose a valid time zone';
  end if;
  insert into public.households (name, time_zone)
    values (trim(household_name), household_zone) returning id into created_household;
  insert into public.household_members (household_id, user_id, role) values (created_household, actor, 'admin');
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (created_household, actor, 'household_created', created_household);
  return created_household;
end;
$$;

create function public.create_invitation(target_household uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare code text := replace(gen_random_uuid()::text, '-', ''); invitation uuid;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can invite members' using errcode = '42501';
  end if;
  if (select count(*) from public.household_members where household_id = target_household and active) >= 6 then
    raise exception 'This household already has six active members';
  end if;
  insert into public.household_invitations (household_id, token_hash, created_by)
    values (target_household, sha256(convert_to(code, 'UTF8')), auth.uid()) returning id into invitation;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'invitation_created', invitation);
  return code;
end;
$$;

create function public.join_household(invite_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); invite public.household_invitations%rowtype;
begin
  if actor is null then raise exception 'Sign in to join a household' using errcode = '42501'; end if;
  perform 1 from public.profiles where id = actor for update;
  select * into invite from public.household_invitations where token_hash = sha256(convert_to(invite_code, 'UTF8'));
  if not found then raise exception 'This invitation is invalid or expired'; end if;

  perform 1 from public.households where id = invite.household_id for update;
  select * into invite from public.household_invitations where id = invite.id for update;
  if exists (select 1 from public.household_members
    where household_id = invite.household_id and user_id = actor and active) then
    return invite.household_id;
  end if;
  if invite.redeemed_at is not null or invite.expires_at <= now() or not exists (
    select 1 from public.household_members where household_id = invite.household_id and user_id = invite.created_by and active and role = 'admin'
  ) then
    raise exception 'This invitation is invalid or expired';
  end if;
  if exists (select 1 from public.household_members where user_id = actor and active) then
    raise exception 'You already belong to a household';
  end if;
  if (select count(*) from public.household_members where household_id = invite.household_id and active) >= 6 then
    raise exception 'This household already has six active members';
  end if;
  insert into public.household_members (household_id, user_id) values (invite.household_id, actor)
    on conflict (household_id, user_id) do update set active = true, role = 'member';
  update public.household_invitations set redeemed_by = actor, redeemed_at = now() where id = invite.id;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (invite.household_id, actor, 'member_joined', actor);
  return invite.household_id;
end;
$$;

create function public.manage_household_member(target_household uuid, target_user uuid, operation text)
returns void language plpgsql security definer set search_path = '' as $$
declare target_role text; new_role text;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can manage household members' using errcode = '42501';
  end if;
  select role into target_role from public.household_members
    where household_id = target_household and user_id = target_user and active;
  if not found then raise exception 'This member is inactive or unknown'; end if;
  if operation is null or operation not in ('promote', 'demote', 'deactivate') then raise exception 'Invalid member operation'; end if;
  new_role := case operation when 'promote' then 'admin' when 'demote' then 'member' else target_role end;
  if target_role = 'admin' and operation in ('demote', 'deactivate') and not exists (
    select 1 from public.household_members where household_id = target_household and user_id <> target_user and role = 'admin' and active
  ) then raise exception 'A household must keep at least one active administrator'; end if;
  if operation <> 'deactivate' and target_role = new_role then return; end if;
  update public.household_members set role = new_role, active = (operation <> 'deactivate')
    where household_id = target_household and user_id = target_user;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, auth.uid(), 'member_updated', target_user, jsonb_build_object('operation', operation));
end;
$$;

create function public.update_household_settings(
  target_household uuid, household_name text, household_zone text, review_mode text, response_minutes integer
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can update household settings' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_timezone_names where name = household_zone) then
    raise exception 'Choose a valid time zone';
  end if;
  update public.households set name = trim(household_name), time_zone = household_zone,
    verification_mode = review_mode, replacement_minutes = response_minutes where id = target_household;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'settings_updated', target_household);
end;
$$;

revoke all on function public.create_household(text, text), public.create_invitation(uuid), public.join_household(text),
  public.manage_household_member(uuid, uuid, text), public.update_household_settings(uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.create_household(text, text), public.create_invitation(uuid), public.join_household(text),
  public.manage_household_member(uuid, uuid, text), public.update_household_settings(uuid, text, text, text, integer)
  to authenticated;

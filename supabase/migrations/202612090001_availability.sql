create table public.member_availability (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  member_id uuid not null,
  state text not null check (state in ('busy', 'out', 'unavailable', 'leave')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  reason text check (char_length(reason) <= 300),
  ended_early_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (household_id, member_id) references public.household_members,
  check (ends_at is null or ends_at > starts_at),
  check (ended_early_at is null or ended_early_at >= starts_at),
  check (cancelled_at is null or cancelled_at < starts_at)
);
create index member_availability_member
  on public.member_availability (household_id, member_id, starts_at desc) where cancelled_at is null;

alter table public.member_availability enable row level security;
revoke all on public.member_availability from anon, authenticated;
grant select on public.member_availability to authenticated;
create policy own_availability_read on public.member_availability for select to authenticated
  using (member_id = (select auth.uid()) and private.is_household_member(household_id));

create function private.availability_at(target_household uuid, target_member uuid, at_time timestamptz)
returns text language sql stable set search_path = '' as $$
  select coalesce((
    select period.state from public.member_availability period
    where period.household_id = target_household and period.member_id = target_member
      and period.cancelled_at is null and period.starts_at <= at_time
      and at_time < coalesce(least(period.ends_at, period.ended_early_at), 'infinity'::timestamptz)
    order by period.starts_at desc limit 1
  ), 'available');
$$;

create function private.can_take_chore(
  target_household uuid, target_member uuid, checked_at timestamptz, deadline timestamptz
) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.household_members
    where household_id = target_household and user_id = target_member and active)
    and private.availability_at(target_household, target_member, checked_at) = 'available'
    and private.availability_at(target_household, target_member, greatest(checked_at, deadline)) = 'available';
$$;

create function public.household_availability(target_household uuid)
returns table (member_id uuid, display_name text, state text)
language sql stable security definer set search_path = '' as $$
  select member.user_id, profile.display_name, private.availability_at(target_household, member.user_id, now())
  from public.household_members member join public.profiles profile on profile.id = member.user_id
  where member.household_id = target_household and member.active
    and private.is_household_member(target_household)
  order by profile.display_name, member.user_id;
$$;

create function public.save_availability(
  target_household uuid, new_state text, local_start timestamp, local_end timestamp, private_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  zone text;
  checked_at timestamptz;
  first_at timestamptz;
  last_at timestamptz;
  period_id uuid;
begin
  select time_zone into zone from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  if new_state is null or new_state not in ('available', 'busy', 'out', 'unavailable', 'leave') then
    raise exception 'Choose an availability status';
  end if;
  checked_at := clock_timestamp();
  if new_state <> 'available' then
    first_at := coalesce(local_start at time zone zone, checked_at);
    last_at := local_end at time zone zone;
    if (local_start is not null and not isfinite(local_start)) or
       (local_end is not null and not isfinite(local_end)) or
       first_at at time zone zone is distinct from coalesce(local_start, checked_at at time zone zone) or
       last_at at time zone zone is distinct from local_end then
      raise exception 'Choose a valid time in the household time zone';
    end if;
    if first_at < checked_at then raise exception 'Choose a future start time or leave it blank to start now'; end if;
    if last_at is not null and last_at <= first_at then raise exception 'The end time must be after the start time'; end if;
  end if;
  if new_state = 'available' or local_start is null then
    update public.member_availability set ended_early_at = checked_at
    where household_id = target_household and member_id = actor and cancelled_at is null
      and starts_at <= checked_at and checked_at < coalesce(least(ends_at, ended_early_at), 'infinity'::timestamptz)
    returning id into period_id;
  end if;
  if new_state = 'available' then
    if period_id is not null then
      insert into public.household_activity (household_id, actor_id, event_type, record_id)
        values (target_household, actor, 'availability_ended', period_id);
    end if;
    return;
  end if;
  if exists (
    select 1 from public.member_availability period
    where period.household_id = target_household and period.member_id = actor and period.cancelled_at is null
      and tstzrange(period.starts_at, least(period.ends_at, period.ended_early_at), '[)')
        && tstzrange(first_at, last_at, '[)')
  ) then raise exception 'This period overlaps another availability entry'; end if;
  insert into public.member_availability (household_id, member_id, state, starts_at, ends_at, reason)
    values (target_household, actor, new_state, first_at, last_at, nullif(trim(private_reason), ''))
    returning id into period_id;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, actor, 'availability_saved', period_id, jsonb_build_object('state', new_state));
end;
$$;

create function public.cancel_availability(target_household uuid, target_period uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare checked_at timestamptz;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  checked_at := clock_timestamp();
  update public.member_availability set cancelled_at = checked_at
    where household_id = target_household and id = target_period and member_id = auth.uid()
      and starts_at > checked_at and cancelled_at is null;
  if not found then raise exception 'This availability entry can no longer be cancelled'; end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'availability_cancelled', target_period);
end;
$$;

revoke all on function private.availability_at(uuid, uuid, timestamptz),
  private.can_take_chore(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.household_availability(uuid), public.save_availability(uuid, text, timestamp, timestamp, text),
  public.cancel_availability(uuid, uuid) from public, anon, authenticated;
grant execute on function public.household_availability(uuid), public.save_availability(uuid, text, timestamp, timestamp, text),
  public.cancel_availability(uuid, uuid) to authenticated;

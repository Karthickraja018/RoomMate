create table public.chore_assignments (
  id bigint generated always as identity primary key,
  household_id uuid not null,
  task_id uuid not null,
  assignee_id uuid not null,
  assigned_by uuid,
  method text not null check (method in ('automatic', 'manual', 'replacement_claim', 'replacement_fallback')),
  assigned_at timestamptz not null default now(),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, assignee_id) references public.household_members,
  foreign key (household_id, assigned_by) references public.household_members
);
create index chore_assignments_rotation on public.chore_assignments (household_id, assignee_id, id desc);
create index chore_assignments_task on public.chore_assignments (household_id, task_id, id desc);

create table public.chore_replacements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  task_id uuid not null,
  previous_assignee uuid not null,
  status text not null default 'open' check (status in ('open', 'escalated', 'claimed', 'assigned', 'cancelled')),
  expires_at timestamptz not null,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, previous_assignee) references public.household_members,
  foreign key (household_id, resolved_by) references public.household_members
);
create unique index one_pending_replacement on public.chore_replacements (household_id, task_id)
  where status in ('open', 'escalated');
create index replacements_due on public.chore_replacements (household_id, expires_at) where status = 'open';

create table public.chore_notifications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  recipient_id uuid not null,
  task_id uuid not null,
  event_type text not null check (event_type in ('assigned', 'replacement_open', 'replacement_escalated')),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, recipient_id) references public.household_members
);
create index chore_notifications_inbox
  on public.chore_notifications (household_id, recipient_id, created_at desc);

alter table public.chore_assignments enable row level security;
alter table public.chore_replacements enable row level security;
alter table public.chore_notifications enable row level security;
revoke all on public.chore_assignments, public.chore_replacements, public.chore_notifications from anon, authenticated;
grant select on public.chore_assignments, public.chore_replacements, public.chore_notifications to authenticated;
create policy assignments_read on public.chore_assignments for select to authenticated
  using (private.is_household_member(household_id));
create policy replacements_read on public.chore_replacements for select to authenticated
  using (private.is_household_member(household_id));
create policy own_chore_notifications_read on public.chore_notifications for select to authenticated
  using (recipient_id = (select auth.uid()) and private.is_household_member(household_id));

create function private.choose_chore_assignee(chore public.tasks, checked_at timestamptz)
returns uuid language sql stable set search_path = '' as $$
  select member.user_id
  from public.household_members member
  cross join lateral (
    select
      coalesce(sum(task.effort_points) filter (where task.status in (
        'assigned', 'reassigned', 'accepted', 'in_progress', 'submitted', 'rejected', 'overdue'
      ) and task.id <> (chore).id), 0) as outstanding_points,
      coalesce(sum(task.effort_points) filter (where task.status = 'approved'
        and task.completed_at >= checked_at - interval '30 days'), 0) as recent_completed_points
    from public.tasks task
    where task.household_id = member.household_id and task.assigned_to = member.user_id
  ) workload
  cross join lateral (
    select max(history.id) as last_assignment,
      count(*) filter (where history.assigned_at >= checked_at - interval '14 days'
        and lower(task.category) = lower((chore).category)) as recent_category_count
    from public.chore_assignments history join public.tasks task
      on task.household_id = history.household_id and task.id = history.task_id
    where history.household_id = member.household_id and history.assignee_id = member.user_id
  ) rotation
  where member.household_id = (chore).household_id and member.active
    and private.can_take_chore(member.household_id, member.user_id, checked_at, (chore).due_at)
  order by workload.outstanding_points, rotation.recent_category_count, workload.recent_completed_points,
    rotation.last_assignment asc nulls first, member.joined_at, member.user_id
  limit 1;
$$;

-- Callers hold the household row lock before reading or changing assignments.
create function private.record_chore_assignment(
  chore public.tasks, new_assignee uuid, source text, actor uuid, checked_at timestamptz
) returns void language plpgsql set search_path = '' as $$
begin
  update public.chore_replacements
    set status = case when source = 'replacement_claim' then 'claimed' else 'assigned' end,
      resolved_at = checked_at, resolved_by = new_assignee
  where household_id = chore.household_id and task_id = chore.id and status in ('open', 'escalated');

  update public.tasks set assigned_to = new_assignee, status = case
    when due_at < checked_at then 'overdue'
    when chore.assigned_to is not null or chore.status in ('available', 'escalated') then 'reassigned'
    else 'assigned'
  end where household_id = chore.household_id and id = chore.id;

  insert into public.chore_assignments (household_id, task_id, assignee_id, assigned_by, method, assigned_at)
    values (chore.household_id, chore.id, new_assignee, actor, source, checked_at);
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (chore.household_id, actor, 'chore_assigned', chore.id,
      jsonb_build_object('assignee', new_assignee, 'previous_assignee', chore.assigned_to, 'method', source));
  insert into public.chore_notifications (household_id, recipient_id, task_id, event_type)
    values (chore.household_id, new_assignee, chore.id, 'assigned');
end;
$$;

create function public.assign_chore(target_household uuid, target_task uuid, target_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  chore public.tasks%rowtype;
  assignee uuid := target_member;
  checked_at timestamptz;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an administrator can assign chores' using errcode = '42501';
  end if;
  select * into chore from public.tasks where household_id = target_household and id = target_task;
  if not found or chore.status in ('submitted', 'approved', 'cancelled') then
    raise exception 'This chore cannot be assigned';
  end if;
  if target_member is null and chore.assigned_to is not null then raise exception 'This chore already has an assignee'; end if;
  checked_at := clock_timestamp();
  if assignee is null then assignee := private.choose_chore_assignee(chore, checked_at); end if;
  if assignee is null then raise exception 'No roommate is available for this chore'; end if;
  if not private.can_take_chore(target_household, assignee, checked_at, chore.due_at) then
    raise exception 'This roommate is unavailable for this chore';
  end if;
  if chore.assigned_to = assignee then return; end if;
  perform private.record_chore_assignment(chore, assignee,
    case when target_member is null then 'automatic' else 'manual' end, auth.uid(), checked_at);
end;
$$;

create function private.open_chore_replacements(target_household uuid, target_member uuid, checked_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare chore public.tasks%rowtype; response_minutes integer;
begin
  select household.replacement_minutes into response_minutes from public.households household where id = target_household;
  for chore in
    select task.* from public.tasks task
    join public.household_members previous_member
      on previous_member.household_id = task.household_id and previous_member.user_id = task.assigned_to
    where task.household_id = target_household and (target_member is null or task.assigned_to = target_member)
      and task.status in ('assigned', 'reassigned', 'accepted', 'in_progress', 'rejected', 'overdue')
      and (not previous_member.active or
        private.availability_at(target_household, task.assigned_to, greatest(checked_at, task.due_at)) <> 'available')
    order by task.due_at, task.id
  loop
    insert into public.chore_replacements (household_id, task_id, previous_assignee, expires_at)
      values (target_household, chore.id, chore.assigned_to, checked_at + make_interval(mins => response_minutes));
    update public.tasks set assigned_to = null, status = 'available'
      where household_id = target_household and id = chore.id;
    insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
      values (target_household, auth.uid(), 'chore_replacement_opened', chore.id,
        jsonb_build_object('previous_assignee', chore.assigned_to));
    insert into public.chore_notifications (household_id, recipient_id, task_id, event_type)
      select target_household, member.user_id, chore.id, 'replacement_open'
      from public.household_members member
      where member.household_id = target_household and member.active and member.user_id <> chore.assigned_to
        and private.can_take_chore(target_household, member.user_id, checked_at, chore.due_at);
  end loop;
end;
$$;

create function private.on_availability_saved()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform private.open_chore_replacements(new.household_id, new.member_id, clock_timestamp());
  return new;
end;
$$;
create trigger availability_opens_replacements after insert on public.member_availability
for each row execute function private.on_availability_saved();

create function private.cancel_chore_replacement()
returns trigger language plpgsql set search_path = '' as $$
begin
  update public.chore_replacements set status = 'cancelled', resolved_at = clock_timestamp()
    where household_id = new.household_id and task_id = new.id and status in ('open', 'escalated');
  return new;
end;
$$;
create trigger chore_cancellation_closes_replacement after update of status on public.tasks
for each row when (new.status = 'cancelled' and old.status is distinct from new.status)
execute function private.cancel_chore_replacement();

create function public.claim_chore_replacement(target_household uuid, target_replacement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  replacement public.chore_replacements%rowtype;
  chore public.tasks%rowtype;
  checked_at timestamptz;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  checked_at := clock_timestamp();
  select * into replacement from public.chore_replacements where household_id = target_household and id = target_replacement;
  if not found or replacement.status <> 'open' or replacement.expires_at <= checked_at then
    raise exception 'This replacement offer is closed';
  end if;
  select * into chore from public.tasks where household_id = target_household and id = replacement.task_id;
  if chore.status <> 'available' or chore.assigned_to is not null then raise exception 'This replacement offer is closed'; end if;
  if actor = replacement.previous_assignee or not private.can_take_chore(target_household, actor, checked_at, chore.due_at) then
    raise exception 'You are not eligible to take this chore';
  end if;
  perform private.record_chore_assignment(chore, actor, 'replacement_claim', actor, checked_at);
end;
$$;

create function public.read_chore_notifications(target_household uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  update public.chore_notifications set read_at = now()
    where household_id = target_household and recipient_id = auth.uid() and read_at is null;
end;
$$;

create function private.process_chore_queue()
returns void language plpgsql security definer set search_path = '' as $$
declare
  household record;
  replacement public.chore_replacements%rowtype;
  chore public.tasks%rowtype;
  assignee uuid;
  checked_at timestamptz;
  local_day date;
begin
  for household in
    select home.id, home.time_zone from public.households home
    where exists (select 1 from public.tasks task where task.household_id = home.id and
      (task.status in ('assigned', 'reassigned', 'accepted', 'in_progress', 'rejected', 'overdue', 'available')
        or (task.status = 'scheduled' and task.scheduled_on >= (now() at time zone home.time_zone)::date)))
    order by home.id for update of home skip locked
  loop
    checked_at := clock_timestamp();
    local_day := (checked_at at time zone household.time_zone)::date;
    perform private.open_chore_replacements(household.id, null, checked_at);
    for replacement in
      select * from public.chore_replacements
      where household_id = household.id and status = 'open' and expires_at <= checked_at
      order by expires_at, id
    loop
      select * into chore from public.tasks where household_id = household.id and id = replacement.task_id;
      assignee := private.choose_chore_assignee(chore, checked_at);
      if assignee is not null then
        perform private.record_chore_assignment(chore, assignee, 'replacement_fallback', null, checked_at);
      else
        update public.chore_replacements set status = 'escalated' where id = replacement.id;
        update public.tasks set status = 'escalated' where household_id = household.id and id = chore.id;
        insert into public.household_activity (household_id, event_type, record_id)
          values (household.id, 'chore_replacement_escalated', chore.id);
        insert into public.chore_notifications (household_id, recipient_id, task_id, event_type)
          select household.id, member.user_id, chore.id, 'replacement_escalated' from public.household_members member
          where member.household_id = household.id and member.active and member.role = 'admin';
      end if;
    end loop;
    for chore in
      select * from public.tasks where household_id = household.id and status = 'scheduled'
        and assigned_to is null and scheduled_on >= local_day
      order by due_at, case priority when 'high' then 0 when 'normal' then 1 else 2 end, id
    loop
      assignee := private.choose_chore_assignee(chore, checked_at);
      if assignee is not null then
        perform private.record_chore_assignment(chore, assignee, 'automatic', null, checked_at);
      end if;
    end loop;
  end loop;
end;
$$;

revoke all on function private.choose_chore_assignee(public.tasks, timestamptz),
  private.record_chore_assignment(public.tasks, uuid, text, uuid, timestamptz),
  private.open_chore_replacements(uuid, uuid, timestamptz), private.on_availability_saved(),
  private.cancel_chore_replacement(), private.process_chore_queue() from public, anon, authenticated;
revoke all on function public.assign_chore(uuid, uuid, uuid), public.claim_chore_replacement(uuid, uuid),
  public.read_chore_notifications(uuid) from public, anon, authenticated;
grant execute on function public.assign_chore(uuid, uuid, uuid), public.claim_chore_replacement(uuid, uuid),
  public.read_chore_notifications(uuid) to authenticated;

select cron.schedule('roommate-assign-and-replace-chores', '* * * * *', $job$select private.process_chore_queue();$job$);

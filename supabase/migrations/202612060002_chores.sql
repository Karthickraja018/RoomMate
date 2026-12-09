create table public.task_templates (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  name text not null check (char_length(trim(name)) between 2 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null check (char_length(trim(category)) between 2 and 50),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  effort_points integer not null check (effort_points between 1 and 100),
  evidence_required boolean not null default false,
  recurrence text not null check (recurrence in ('daily', 'weekly')),
  weekday smallint,
  due_time time not null,
  starts_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (household_id, id),
  check ((recurrence = 'daily' and weekday is null) or
    (recurrence = 'weekly' and weekday is not null and weekday between 1 and 7))
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  template_id uuid,
  name text not null check (char_length(trim(name)) between 2 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null check (char_length(trim(category)) between 2 and 50),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  effort_points integer not null check (effort_points between 1 and 100),
  evidence_required boolean not null default false,
  recurrence text not null check (recurrence in ('ad_hoc', 'daily', 'weekly')),
  scheduled_on date not null,
  due_at timestamptz not null,
  assigned_to uuid,
  status text not null default 'scheduled' check (status in (
    'scheduled', 'available', 'assigned', 'accepted', 'in_progress', 'submitted',
    'approved', 'rejected', 'overdue', 'reassigned', 'escalated', 'cancelled'
  )),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (household_id, id),
  unique (template_id, scheduled_on),
  foreign key (household_id, template_id) references public.task_templates (household_id, id),
  foreign key (household_id, assigned_to) references public.household_members,
  check ((recurrence = 'ad_hoc') = (template_id is null))
);
create index tasks_household_date on public.tasks (household_id, scheduled_on desc, id desc);
create index tasks_household_assignee on public.tasks (household_id, assigned_to, status);

alter table public.task_templates enable row level security;
alter table public.tasks enable row level security;
revoke all on public.task_templates, public.tasks from anon, authenticated;
grant select on public.task_templates, public.tasks to authenticated;
create policy templates_read on public.task_templates for select to authenticated
  using (private.is_household_member(household_id));
create policy tasks_read on public.tasks for select to authenticated
  using (private.is_household_member(household_id));

create function public.save_task_template(
  target_household uuid, target_template uuid, task_name text, task_description text,
  task_category text, task_priority text, points integer, photo_required boolean,
  frequency text, weekly_day smallint, local_due_time time, first_day date, enabled boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare saved_id uuid;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can edit recurring chores' using errcode = '42501';
  end if;
  if target_template is null then
    insert into public.task_templates (
      household_id, name, description, category, priority, effort_points, evidence_required,
      recurrence, weekday, due_time, starts_on, active
    ) values (
      target_household, trim(task_name), trim(task_description), trim(task_category), task_priority, points,
      photo_required, frequency, weekly_day, local_due_time, first_day, enabled
    ) returning id into saved_id;
  else
    update public.task_templates set name = trim(task_name), description = trim(task_description),
      category = trim(task_category), priority = task_priority, effort_points = points, evidence_required = photo_required,
      recurrence = frequency, weekday = weekly_day, due_time = local_due_time, starts_on = first_day, active = enabled
    where household_id = target_household and id = target_template returning id into saved_id;
    if not found then raise exception 'Recurring chore not found'; end if;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), case when target_template is null then 'template_created' else 'template_updated' end, saved_id);
  return saved_id;
end;
$$;

create function public.create_chore(
  target_household uuid, task_name text, task_description text, task_category text, task_priority text,
  points integer, photo_required boolean, local_due_time time, scheduled_day date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare zone text; saved_id uuid;
begin
  select time_zone into zone from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  insert into public.tasks (
    household_id, name, description, category, priority, effort_points, evidence_required, recurrence, scheduled_on, due_at
  ) values (
    target_household, trim(task_name), trim(task_description), trim(task_category), task_priority,
    points, photo_required, 'ad_hoc', scheduled_day, (scheduled_day + local_due_time) at time zone zone
  ) returning id into saved_id;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'task_created', saved_id);
  return saved_id;
end;
$$;

create function public.cancel_chore(target_household uuid, target_task uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can cancel chores' using errcode = '42501';
  end if;
  update public.tasks set status = 'cancelled'
  where household_id = target_household and id = target_task
    and status not in ('submitted', 'approved', 'cancelled');
  if not found then raise exception 'This chore cannot be cancelled'; end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'task_cancelled', target_task);
end;
$$;

create function private.generate_recurring_tasks(run_at timestamptz default now())
returns integer language sql security definer set search_path = '' as $$
  with due_templates as (
    select template.*, (run_at at time zone household.time_zone)::date as local_day, household.time_zone
    from public.task_templates template
    join public.households household on household.id = template.household_id
    where template.active
  ), generated as (
    insert into public.tasks (
      household_id, template_id, name, description, category, priority, effort_points,
      evidence_required, recurrence, scheduled_on, due_at
    )
    select household_id, id, name, description, category, priority, effort_points,
      evidence_required, recurrence, local_day, (local_day + due_time) at time zone time_zone
    from due_templates
    where starts_on <= local_day and (recurrence = 'daily' or weekday = extract(isodow from local_day))
    on conflict (template_id, scheduled_on) do nothing
    returning id, household_id
  ), audited as (
    insert into public.household_activity (household_id, event_type, record_id)
    select household_id, 'task_generated', id from generated
    returning id
  )
  select count(*)::integer from audited;
$$;

revoke all on function private.generate_recurring_tasks(timestamptz) from public, anon, authenticated;
revoke all on function
  public.save_task_template(uuid, uuid, text, text, text, text, integer, boolean, text, smallint, time, date, boolean),
  public.create_chore(uuid, text, text, text, text, integer, boolean, time, date), public.cancel_chore(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  public.save_task_template(uuid, uuid, text, text, text, text, integer, boolean, text, smallint, time, date, boolean),
  public.create_chore(uuid, text, text, text, text, integer, boolean, time, date), public.cancel_chore(uuid, uuid)
  to authenticated;

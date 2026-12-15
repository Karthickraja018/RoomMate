-- Lets an administrator choose which days of the week a daily recurring chore happens.
-- A null list keeps the old behaviour: every day.
alter table public.task_templates add column days smallint[];
alter table public.task_templates add constraint task_templates_days_check
  check (days is null or (recurrence = 'daily' and cardinality(days) between 1 and 7 and days <@ array[1,2,3,4,5,6,7]::smallint[]));

drop function public.save_task_template(uuid, uuid, text, text, text, text, integer, boolean, text, smallint, time, date, boolean);

create function public.save_task_template(
  target_household uuid, target_template uuid, task_name text, task_description text,
  task_category text, task_priority text, points integer, photo_required boolean,
  frequency text, weekly_day smallint, local_due_time time, first_day date, enabled boolean,
  chosen_days smallint[] default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare saved_id uuid; picked smallint[];
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can edit recurring chores' using errcode = '42501';
  end if;
  -- Every day of the week is the same as no restriction.
  select array_agg(day order by day) into picked from (select distinct unnest(chosen_days) as day) days;
  if frequency <> 'daily' or picked is null or cardinality(picked) = 7 then picked := null; end if;
  if target_template is null then
    insert into public.task_templates (
      household_id, name, description, category, priority, effort_points, evidence_required,
      recurrence, weekday, days, due_time, starts_on, active
    ) values (
      target_household, trim(task_name), trim(task_description), trim(task_category), task_priority, points,
      photo_required, frequency, weekly_day, picked, local_due_time, first_day, enabled
    ) returning id into saved_id;
  else
    update public.task_templates set name = trim(task_name), description = trim(task_description),
      category = trim(task_category), priority = task_priority, effort_points = points, evidence_required = photo_required,
      recurrence = frequency, weekday = weekly_day, days = picked, due_time = local_due_time, starts_on = first_day, active = enabled
    where household_id = target_household and id = target_template returning id into saved_id;
    if not found then raise exception 'Recurring chore not found'; end if;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), case when target_template is null then 'template_created' else 'template_updated' end, saved_id);
  return saved_id;
end;
$$;

revoke all on function
  public.save_task_template(uuid, uuid, text, text, text, text, integer, boolean, text, smallint, time, date, boolean, smallint[])
  from public, anon, authenticated;
grant execute on function
  public.save_task_template(uuid, uuid, text, text, text, text, integer, boolean, text, smallint, time, date, boolean, smallint[])
  to authenticated;

create or replace function private.generate_recurring_tasks(run_at timestamptz default now())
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
    where starts_on <= local_day and (
      (recurrence = 'daily' and (days is null or extract(isodow from local_day)::smallint = any(days)))
      or weekday = extract(isodow from local_day))
    on conflict (template_id, scheduled_on) do nothing
    returning id, household_id
  ), audited as (
    insert into public.household_activity (household_id, event_type, record_id)
    select household_id, 'task_generated', id from generated
    returning id
  )
  select count(*)::integer from audited;
$$;

create or replace function public.household_activity_metrics(home uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with calendar as (
    select (now() at time zone time_zone)::date as today from public.households
    where id = home and private.is_household_member(home)
  ), todays_templates as (
    select template.id
    from public.task_templates template cross join calendar
    where template.household_id = home and template.active and template.starts_on <= calendar.today
      and ((template.recurrence = 'daily' and (template.days is null or extract(isodow from calendar.today)::smallint = any(template.days)))
        or template.weekday = extract(isodow from calendar.today))
  )
  select jsonb_build_object(
    'approved', (select count(*) from public.tasks where household_id = home and status = 'approved'),
    'chores', (select count(*) from public.tasks where household_id = home and status <> 'cancelled'),
    'replacement_total', (select count(*) from public.chore_replacements where household_id = home and status <> 'cancelled'),
    'replacement_resolved', (select count(*) from public.chore_replacements where household_id = home and status in ('claimed', 'assigned')),
    'scheduled_today', (select count(*) from todays_templates),
    'generated_today', (select count(*) from public.tasks task join todays_templates template on task.template_id = template.id
      where task.household_id = home and task.scheduled_on = calendar.today),
    'grocery_total', case when private.household_feature_enabled(home, 'groceries') then (select count(*) from public.grocery_items where household_id = home and state <> 'removed') end,
    'grocery_purchased', case when private.household_feature_enabled(home, 'groceries') then (select count(*) from public.grocery_items where household_id = home and state = 'purchased') end,
    'expenses', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.expenses where household_id = home) end,
    'reconciled', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.expenses expense where expense.household_id = home and expense.total_paise = (
      select sum(share.share_paise) from public.expense_shares share where share.expense_id = expense.id)) end,
    'participating', case when private.household_feature_enabled(home, 'contributions') then (select count(distinct member_id) from public.contribution_awards where household_id = home) end,
    'settled', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.settlements where household_id = home and state = 'completed') end
  ) from calendar;
$$;

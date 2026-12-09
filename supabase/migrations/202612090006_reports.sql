create function public.household_report(home uuid, period text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with settings as (
    select time_zone as zone, (now() at time zone time_zone)::date as today
    from public.households where id = home and private.is_household_member(home)
  ), calendar as (
    select zone, today, date_trunc('week', today::timestamp)::date as week_start,
      date_trunc('month', today::timestamp)::date as month_start from settings
  ), awards as (
    select award.*, (award.awarded_at at time zone calendar.zone)::date as done_on
    from public.contribution_awards award cross join calendar where award.household_id = home
  ), period_awards as (
    select awards.* from awards cross join calendar
    where period = 'all' or done_on >= case when period = 'week' then week_start else month_start end
  ), workload as (
    select assigned_to, count(*) as assigned_tasks, sum(effort_points) as pending_points,
      count(*) filter (where status <> 'submitted' and due_at < now()) as overdue
    from public.tasks where household_id = home and assigned_to is not null
      and status not in ('approved', 'cancelled')
    group by assigned_to
  ), periods_by_member as (
    select member_id, count(*) filter (where done_on = today) as done_today,
      count(*) filter (where done_on >= week_start) as done_week,
      count(*) filter (where done_on >= month_start) as done_month,
      sum(points) as total_points from awards cross join calendar group by member_id
  ), period_scores as (
    select member_id, sum(points) as points, count(*) as completed
    from period_awards group by member_id
  ), replacement_scores as (
    select assignee_id, count(*) filter (where method = 'replacement_claim') as accepted_replacements,
      count(*) as assignments
    from public.chore_assignments history cross join calendar where history.household_id = home
      and (period = 'all' or (history.assigned_at at time zone calendar.zone)::date >=
        case when period = 'week' then week_start else month_start end)
    group by assignee_id
  ), approved_categories as (
    select award.member_id, lower(trim(award.category)) as category, count(*) as completed
    from awards award group by award.member_id, lower(trim(award.category))
  ), participation_days as (
    select distinct member_id, done_on from awards
  ), streak_groups as (
    select member_id, done_on, done_on - row_number() over (partition by member_id order by done_on)::integer as run
    from participation_days
  ), streak_lengths as (
    select member_id, count(*) as days, max(done_on) as last_day from streak_groups group by member_id, run
  ), badges as (
    select member_id, case
      when category = 'cooking' then 'Master Chef'
      when category = 'kitchen' then 'Dishwashing Warrior'
      when category = 'cleaning' then 'Cleaning Champion'
      when category in ('groceries', 'grocery') then 'Grocery Hero'
      when category = 'bathroom' then 'Bathroom Specialist'
    end as badge from approved_categories where completed >= 3
    union select distinct award.member_id, 'Emergency Rescuer'
      from awards award where exists (select 1 from public.chore_assignments history where history.task_id = award.task_id
        and history.assignee_id = award.member_id and history.method = 'replacement_claim')
    union select distinct member_id, 'Consistency King' from streak_lengths where days >= 5
  ), roommates as (
    select member.user_id as id, profile.display_name as name, member.active,
      coalesce(scores.points, 0) as points, coalesce(scores.completed, 0) as completed,
      coalesce(workload.assigned_tasks, 0) as pending, coalesce(workload.pending_points, 0) as pending_points,
      coalesce(workload.overdue, 0) as overdue, coalesce(replacement_scores.accepted_replacements, 0) as replacements,
      coalesce(replacement_scores.assignments, 0) as assignments,
      coalesce(dates.done_today, 0) as today, coalesce(dates.done_week, 0) as week, coalesce(dates.done_month, 0) as month,
      coalesce(dates.total_points, 0) as lifetime_points,
      coalesce((select max(streak.days) from streak_lengths streak
        where streak.member_id = member.user_id and streak.last_day >= calendar.today - 1), 0) as streak,
      coalesce((select jsonb_agg(badge order by badge) from badges where member_id = member.user_id and badge is not null), '[]') as badges
    from public.household_members member join public.profiles profile on profile.id = member.user_id cross join calendar
    left join workload on workload.assigned_to = member.user_id
    left join periods_by_member dates on dates.member_id = member.user_id
    left join period_scores scores on scores.member_id = member.user_id
    left join replacement_scores on replacement_scores.assignee_id = member.user_id
    where member.household_id = home
  ), categories as (
    select member_id, category, count(*) as completed, sum(points) as points
    from period_awards group by member_id, category
  ), timeline as (
    select dates.start::date as starts_on, 'week' as scale, coalesce(sum(awards.points), 0) as points
    from calendar cross join lateral generate_series(
      (calendar.week_start - 35)::timestamp, calendar.week_start::timestamp, interval '1 week'
    ) dates(start)
    left join awards on awards.done_on >= dates.start::date and awards.done_on < dates.start::date + 7
    group by dates.start
    union all
    select dates.start::date, 'month', coalesce(sum(awards.points), 0)
    from calendar cross join lateral generate_series(
      calendar.month_start - interval '5 months', calendar.month_start::timestamp, interval '1 month'
    ) dates(start)
    left join awards on awards.done_on >= dates.start::date and awards.done_on < (dates.start + interval '1 month')::date
    group by dates.start
  ), counts as (
    select count(*) filter (where status <> 'cancelled') as tasks,
      count(*) filter (where status = 'approved') as done,
      count(*) filter (where status not in ('approved', 'cancelled')) as pending,
      count(*) filter (where status not in ('approved', 'cancelled', 'submitted') and due_at < now()) as overdue,
      (select count(*) from public.chore_replacements where household_id = home and status in ('open', 'escalated')) as needs_cover
    from public.tasks where household_id = home
  )
  select jsonb_build_object(
    'counts', (select to_jsonb(counts) from counts),
    'roommates', coalesce((select jsonb_agg(roommates order by points desc, completed desc, name, id) from roommates), '[]'),
    'categories', coalesce((select jsonb_agg(categories order by points desc, category) from categories), '[]'),
    'timeline', coalesce((select jsonb_agg(timeline order by starts_on) from timeline), '[]')
  ) from calendar;
$$;

create function public.household_activity_metrics(home uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with calendar as (
    select (now() at time zone time_zone)::date as today from public.households
    where id = home and private.is_household_member(home)
  ), todays_templates as (
    select template.id
    from public.task_templates template cross join calendar
    where template.household_id = home and template.active and template.starts_on <= calendar.today
      and (template.recurrence = 'daily' or template.weekday = extract(isodow from calendar.today))
  )
  select jsonb_build_object(
    'approved', (select count(*) from public.tasks where household_id = home and status = 'approved'),
    'chores', (select count(*) from public.tasks where household_id = home and status <> 'cancelled'),
    'replacement_total', (select count(*) from public.chore_replacements where household_id = home and status <> 'cancelled'),
    'replacement_resolved', (select count(*) from public.chore_replacements where household_id = home and status in ('claimed', 'assigned')),
    'scheduled_today', (select count(*) from todays_templates),
    'generated_today', (select count(*) from public.tasks task join todays_templates template on task.template_id = template.id
      where task.household_id = home and task.scheduled_on = calendar.today),
    'grocery_total', (select count(*) from public.grocery_items where household_id = home and state <> 'removed'),
    'grocery_purchased', (select count(*) from public.grocery_items where household_id = home and state = 'purchased'),
    'expenses', (select count(*) from public.expenses where household_id = home),
    'reconciled', (select count(*) from public.expenses expense where expense.household_id = home and expense.total_paise = (
      select sum(share.share_paise) from public.expense_shares share where share.expense_id = expense.id)),
    'participating', (select count(distinct member_id) from public.contribution_awards where household_id = home),
    'settled', (select count(*) from public.settlements where household_id = home and state = 'completed')
  ) from calendar;
$$;

create function public.current_grocery_work(home uuid)
returns table (task_id uuid, requested_by uuid, assignee uuid, status text, due_at timestamptz, replacement boolean)
language sql stable security definer set search_path = '' as $$
  select task.id, work.requested_by, task.assigned_to, task.status, task.due_at,
    exists (select 1 from public.chore_replacements offer where offer.task_id = task.id and offer.status in ('open', 'escalated'))
  from public.grocery_chores work join public.tasks task on task.household_id = work.household_id and task.id = work.task_id
  where work.household_id = home and private.is_household_member(home) and task.status not in ('approved', 'cancelled')
    and not exists (select 1 from public.shopping_trips trip where trip.task_id = task.id)
  order by task.created_at desc, task.id limit 1;
$$;

revoke all on function public.household_report(uuid, text), public.household_activity_metrics(uuid),
  public.current_grocery_work(uuid) from public, anon, authenticated;
grant execute on function public.household_report(uuid, text), public.household_activity_metrics(uuid),
  public.current_grocery_work(uuid) to authenticated;

-- Recurring chores take turns. A daily chore goes to a different roommate each day, and a weekly
-- chore to a different roommate each week. The roommate who has waited longest since their last turn
-- on that same recurring chore is chosen first. Workload and the existing fairness rules break ties,
-- and availability still applies, so an unavailable roommate is skipped for that day only.
create or replace function private.choose_chore_assignee(chore public.tasks, checked_at timestamptz)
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
  cross join lateral (
    select max(history.id) as last_turn
    from public.chore_assignments history join public.tasks task
      on task.household_id = history.household_id and task.id = history.task_id
    where (chore).template_id is not null
      and history.household_id = member.household_id and history.assignee_id = member.user_id
      and task.template_id = (chore).template_id and task.id <> (chore).id
  ) turn
  where member.household_id = (chore).household_id and member.active
    and private.can_take_chore(member.household_id, member.user_id, checked_at, (chore).due_at)
  order by turn.last_turn asc nulls first, workload.outstanding_points, rotation.recent_category_count,
    workload.recent_completed_points, rotation.last_assignment asc nulls first, member.joined_at, member.user_id
  limit 1;
$$;

revoke all on function private.choose_chore_assignee(public.tasks, timestamptz) from public, anon, authenticated;

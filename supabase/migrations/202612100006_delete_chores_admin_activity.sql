-- Administrators can delete chores and recurring chores that were created by mistake,
-- and the administrators' own housekeeping no longer appears in roommates' activity feed.

create function private.erase_tasks(home uuid, doomed uuid[])
returns void language plpgsql set search_path = '' as $$
begin
  delete from public.chore_votes where household_id = home and submission_id in (
    select id from public.chore_submissions where household_id = home and task_id = any(doomed));
  delete from public.contribution_awards where household_id = home and task_id = any(doomed);
  delete from public.chore_submissions where household_id = home and task_id = any(doomed);
  delete from public.chore_swaps where household_id = home and task_id = any(doomed);
  delete from public.chore_replacements where household_id = home and task_id = any(doomed);
  delete from public.chore_assignments where household_id = home and task_id = any(doomed);
  delete from public.chore_notifications where household_id = home and task_id = any(doomed);
  -- Groceries a cook asked for stay on the shopping list.
  update public.grocery_items set requested_for_task = null where household_id = home and requested_for_task = any(doomed);
  delete from public.grocery_chores where household_id = home and task_id = any(doomed);
  delete from public.tasks where household_id = home and id = any(doomed);
  -- Earlier activity about these chores would only point at pages that no longer exist.
  delete from public.household_activity where household_id = home and record_id = any(doomed);
end;
$$;

-- Finished work, points and recorded purchases are history, so those chores stay.
create function private.has_chore_history(home uuid, doomed uuid[])
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.tasks where household_id = home and id = any(doomed) and status = 'approved')
    or exists (select 1 from public.shopping_trips where household_id = home and task_id = any(doomed))
    or exists (select 1 from public.contribution_awards where household_id = home and task_id = any(doomed));
$$;

create function public.delete_chore(target_household uuid, target_task uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chore public.tasks%rowtype;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can delete chores' using errcode = '42501';
  end if;
  select * into chore from public.tasks where household_id = target_household and id = target_task;
  if not found then raise exception 'This chore no longer exists'; end if;
  if chore.template_id is not null then
    raise exception 'Cancel this chore, or delete its recurring chore, because it repeats on a schedule';
  end if;
  if private.has_chore_history(target_household, array[target_task]) then
    raise exception 'This chore has completed work on record and cannot be deleted';
  end if;
  perform private.erase_tasks(target_household, array[target_task]);
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, auth.uid(), 'task_deleted', target_task, jsonb_build_object('name', chore.name));
end;
$$;

create function public.delete_task_template(target_household uuid, target_template uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare template public.task_templates%rowtype; doomed uuid[];
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can delete recurring chores' using errcode = '42501';
  end if;
  select * into template from public.task_templates where household_id = target_household and id = target_template;
  if not found then raise exception 'This recurring chore no longer exists'; end if;
  select coalesce(array_agg(id), '{}') into doomed from public.tasks where household_id = target_household and template_id = target_template;
  if private.has_chore_history(target_household, doomed) then
    raise exception 'This recurring chore has completed work on record, so pause it instead';
  end if;
  perform private.erase_tasks(target_household, doomed);
  delete from public.task_template_rotation where household_id = target_household and template_id = target_template;
  delete from public.task_templates where household_id = target_household and id = target_template;
  delete from public.household_activity where household_id = target_household and record_id = target_template;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, auth.uid(), 'template_deleted', target_template, jsonb_build_object('name', template.name));
end;
$$;

revoke all on function private.erase_tasks(uuid, uuid[]), private.has_chore_history(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.delete_chore(uuid, uuid), public.delete_task_template(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_chore(uuid, uuid), public.delete_task_template(uuid, uuid) to authenticated;

-- Roommates see what happened in the household, but not the administrators' housekeeping.
drop policy activity_read on public.household_activity;
create policy activity_read on public.household_activity for select to authenticated using (
  private.is_household_member(household_id) and (
    private.is_household_member(household_id, true)
    or not (
      event_type in ('household_created', 'invitation_created', 'member_updated', 'settings_updated', 'template_created',
        'template_updated', 'template_deleted', 'task_cancelled', 'task_deleted', 'expense_category_updated')
      or (event_type = 'chore_assigned' and actor_id is not null and details ->> 'method' in ('manual', 'automatic'))
    )
  )
);

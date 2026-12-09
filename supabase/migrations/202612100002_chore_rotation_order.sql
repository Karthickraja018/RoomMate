-- An administrator can fix the order in which roommates take a recurring chore. The calendar decides
-- whose turn it is: the first roommate takes the first day (or week), the second takes the next, and the
-- order then repeats. If the designated roommate is busy or no longer active, the next roommate in the
-- order takes that turn. A chore without an order keeps using the automatic rotation.
create table public.task_template_rotation (
  household_id uuid not null,
  template_id uuid not null,
  position smallint not null check (position between 1 and 6),
  member_id uuid not null,
  primary key (template_id, position),
  unique (template_id, member_id),
  foreign key (household_id, template_id) references public.task_templates (household_id, id),
  foreign key (household_id, member_id) references public.household_members (household_id, user_id)
);

alter table public.task_template_rotation enable row level security;
revoke all on public.task_template_rotation from anon, authenticated;
grant select on public.task_template_rotation to authenticated;
create policy rotation_read on public.task_template_rotation for select to authenticated
  using (private.is_household_member(household_id));

create function public.set_template_rotation(target_household uuid, target_template uuid, ordered_members uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare chosen uuid[] := coalesce(ordered_members, '{}'::uuid[]);
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can edit recurring chores' using errcode = '42501';
  end if;
  perform 1 from public.task_templates where household_id = target_household and id = target_template;
  if not found then raise exception 'Recurring chore not found'; end if;
  if cardinality(chosen) > 6
    or (select count(distinct picked) from unnest(chosen) as picked) <> cardinality(chosen)
    or exists (
      select 1 from unnest(chosen) as picked
      where not exists (select 1 from public.household_members member
        where member.household_id = target_household and member.user_id = picked and member.active)
    ) then
    raise exception 'Choose each active roommate at most once';
  end if;

  delete from public.task_template_rotation where template_id = target_template;
  insert into public.task_template_rotation (household_id, template_id, position, member_id)
    select target_household, target_template, ordinality::smallint, picked
    from unnest(chosen) with ordinality as ordered(picked, ordinality);
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'template_updated', target_template);
end;
$$;

revoke all on function public.set_template_rotation(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.set_template_rotation(uuid, uuid, uuid[]) to authenticated;

-- The previous automatic choice stays available as the balanced fallback.
alter function private.choose_chore_assignee(public.tasks, timestamptz) rename to balanced_chore_assignee;

create function private.choose_chore_assignee(chore public.tasks, checked_at timestamptz)
returns uuid language plpgsql stable set search_path = '' as $$
declare
  slots integer;
  turn integer;
  picked uuid;
  template public.task_templates%rowtype;
begin
  if chore.template_id is not null then
    select count(*) into slots from public.task_template_rotation where template_id = chore.template_id;
    if slots > 0 then
      select * into template from public.task_templates where id = chore.template_id;
      turn := case when template.recurrence = 'weekly'
        then (chore.scheduled_on - template.starts_on) / 7 else chore.scheduled_on - template.starts_on end;
      turn := ((turn % slots) + slots) % slots;
      select rotation.member_id into picked
      from public.task_template_rotation rotation
      where rotation.template_id = chore.template_id
        and private.can_take_chore(rotation.household_id, rotation.member_id, checked_at, chore.due_at)
      order by ((rotation.position - 1 - turn) % slots + slots) % slots
      limit 1;
      if picked is not null then return picked; end if;
    end if;
  end if;
  return private.balanced_chore_assignee(chore, checked_at);
end;
$$;

revoke all on function private.choose_chore_assignee(public.tasks, timestamptz) from public, anon, authenticated;

create table public.notification_preferences (
  household_id uuid not null,
  member_id uuid not null,
  tone text not null default 'plain' check (tone in ('plain', 'playful', 'bold')),
  sound boolean not null default false,
  quiet_start time,
  quiet_end time,
  cooldown_minutes integer not null default 5 check (cooldown_minutes between 0 and 120),
  primary key (household_id, member_id),
  foreign key (household_id, member_id) references public.household_members,
  check ((quiet_start is null) = (quiet_end is null)),
  check (quiet_start is distinct from quiet_end or quiet_start is null)
);
alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from anon, authenticated;
grant select on public.notification_preferences to authenticated;
create policy own_notice_settings_read on public.notification_preferences for select to authenticated
  using (member_id = (select auth.uid()) and private.is_household_member(household_id));

create function public.save_notification_preferences(
  home uuid, notice_tone text, sound_enabled boolean, quiet_from time, quiet_to time, cooldown integer
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = home for share;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  insert into public.notification_preferences (household_id, member_id, tone, sound, quiet_start, quiet_end, cooldown_minutes)
    values (home, auth.uid(), notice_tone, sound_enabled, quiet_from, quiet_to, cooldown)
  on conflict (household_id, member_id) do update set tone = excluded.tone, sound = excluded.sound,
    quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end, cooldown_minutes = excluded.cooldown_minutes;
end;
$$;
revoke all on function public.save_notification_preferences(uuid, text, boolean, time, time, integer) from public, anon, authenticated;
grant execute on function public.save_notification_preferences(uuid, text, boolean, time, time, integer) to authenticated;

create function private.announce_availability()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform private.notify_roommates(new.household_id, 'availability_changed', null, new.record_id, null, new.actor_id);
  return new;
end;
$$;
create trigger notify_availability_change after insert on public.household_activity
for each row when (new.event_type in ('availability_saved', 'availability_ended', 'availability_cancelled'))
execute function private.announce_availability();

create function private.announce_replacement_resolution()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform private.notify_roommates(new.household_id, case when new.status = 'claimed' then 'replacement_claimed'
    else 'replacement_assigned' end, new.task_id, new.id, array[new.previous_assignee], new.resolved_by);
  return new;
end;
$$;
create trigger notify_replacement_resolution after update of status on public.chore_replacements
for each row when (old.status in ('open', 'escalated') and new.status in ('claimed', 'assigned'))
execute function private.announce_replacement_resolution();

create unique index chore_notification_reminder_once on public.chore_notifications (household_id, task_id, recipient_id, event_type)
  where event_type in ('deadline_soon', 'deadline_passed');

create function private.send_chore_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, task_id, event_type)
  select task.household_id, task.assigned_to, task.id,
    case when task.due_at <= now() then 'deadline_passed' else 'deadline_soon' end
  from public.tasks task join public.household_members member on member.household_id = task.household_id
    and member.user_id = task.assigned_to and member.active
  where task.status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'rejected', 'overdue')
    and task.due_at between now() - interval '7 days' and now() + interval '1 hour'
  on conflict do nothing;
$$;
revoke all on function private.send_chore_reminders(), private.announce_availability(),
  private.announce_replacement_resolution() from public, anon, authenticated;
select cron.schedule('roommate-chore-reminders', '* * * * *', $job$select private.send_chore_reminders();$job$);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'chore_notifications'
  ) then
    alter publication supabase_realtime add table public.chore_notifications;
  end if;
end;
$$;

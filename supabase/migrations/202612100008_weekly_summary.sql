-- A short personal summary every Sunday morning: what you owe or are owed, your chores, and bills due soon.
-- It replaces a lot of "did you pay yet?" messages, because everyone sees the same facts at the same time.

-- A notification can carry its own message, so a summary can say something specific to one person.
alter table public.chore_notifications add column message text check (char_length(message) <= 400);
alter table public.households add column last_weekly_summary date;

alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared',
  'payment_sent', 'payment_declined', 'bill_upcoming', 'bill_due', 'weekly_summary'
));

create function private.rupees(paise bigint)
returns text language sql immutable set search_path = '' as $$
  select '₹' || regexp_replace(to_char(abs(paise) / 100.0, 'FM999,999,999,990.00'), '\.00$', '');
$$;
revoke all on function private.rupees(bigint) from public, anon, authenticated;

create function private.send_weekly_summaries(run_at timestamptz default now())
returns integer language plpgsql security definer set search_path = '' as $$
declare
  home record;
  member record;
  local_day date;
  owed bigint;
  finished integer;
  coming integer;
  late integer;
  bills text;
  money text;
  chores text;
  sent integer := 0;
begin
  for home in select id, time_zone, last_weekly_summary from public.households order by id for update skip locked loop
    continue when extract(hour from run_at at time zone home.time_zone) < 9;
    local_day := (run_at at time zone home.time_zone)::date;
    continue when extract(isodow from local_day) <> 7 or home.last_weekly_summary = local_day;

    for member in select user_id from public.household_members where household_id = home.id and active loop
      select net_paise into owed from private.household_net_balances(home.id) where member_id = member.user_id;
      select count(*) filter (where status = 'approved' and completed_at >= run_at - interval '7 days'),
        count(*) filter (where status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'rejected', 'overdue')
          and due_at >= run_at and due_at < run_at + interval '7 days'),
        count(*) filter (where status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'rejected', 'overdue') and due_at < run_at)
      into finished, coming, late
      from public.tasks where household_id = home.id and assigned_to = member.user_id;
      select string_agg(bill.name, ', ' order by bill.due_day) into bills
      from public.recurring_bills bill
      where bill.household_id = home.id and bill.active and member.user_id = any(bill.member_ids)
        and (case when make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) < local_day
          then make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) + interval '1 month'
          else make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) end)::date - local_day <= 7;

      money := case when coalesce(owed, 0) < 0 then 'You owe ' || private.rupees(-owed)
        when coalesce(owed, 0) > 0 then 'You are owed ' || private.rupees(owed) else 'You are all settled up' end;
      chores := finished || ' chore' || case when finished = 1 then '' else 's' end || ' done this week, ' || coming || ' coming up'
        || case when late > 0 then ', ' || late || ' overdue' else '' end;
      insert into public.chore_notifications (household_id, recipient_id, event_type, message)
        values (home.id, member.user_id, 'weekly_summary',
          left(money || '. ' || chores || coalesce('. Due soon: ' || bills, '') || '.', 400));
      sent := sent + 1;
    end loop;
    update public.households set last_weekly_summary = local_day where id = home.id;
  end loop;
  return sent;
end;
$$;
revoke all on function private.send_weekly_summaries(timestamptz) from public, anon, authenticated;
select cron.schedule('roommate-weekly-summary', '20 * * * *', $job$select private.send_weekly_summaries();$job$);

-- Pay a roommate by UPI and have them confirm it, and bills that repeat every month.

-- 1. UPI ids, so a payment can open the paying app with the amount filled in.
alter table public.profiles add column upi_id text
  check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,63}$');

create function public.save_upi_id(new_upi text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to save your UPI ID' using errcode = '42501'; end if;
  update public.profiles set upi_id = nullif(trim(new_upi), '') where id = auth.uid();
end;
$$;
revoke all on function public.save_upi_id(text) from public, anon, authenticated;
grant execute on function public.save_upi_id(text) to authenticated;

-- 2. A payment the payer says they made waits for the receiver to confirm it.
alter table public.settlements drop constraint settlements_state_check;
alter table public.settlements add check (state in ('requested', 'sent', 'completed', 'cancelled'));

alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared',
  'payment_sent', 'payment_declined', 'bill_upcoming', 'bill_due'
));

create function public.report_payment(target_household uuid, target_settlement uuid, sender uuid, receiver uuid, amount bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  if actor is distinct from sender then raise exception 'Only the person paying can report this payment'; end if;
  if exists (select 1 from public.settlements where id = target_settlement and household_id = target_household and recorded_by = actor) then return; end if;
  if exists (select 1 from public.settlements where household_id = target_household and sender_id = sender
    and receiver_id = receiver and state = 'sent') then
    raise exception 'A payment to this roommate is already waiting for confirmation';
  end if;
  perform private.ensure_settlement_balances(target_household, sender, receiver, amount);
  insert into public.settlements (id, household_id, sender_id, receiver_id, amount_paise, recorded_by, state)
    values (target_settlement, target_household, sender, receiver, amount, actor, 'sent');
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, 'payment_sent', target_settlement);
  perform private.notify_roommates(target_household, 'payment_sent', null, target_settlement, array[receiver], actor);
end;
$$;

create function public.confirm_payment(target_household uuid, target_settlement uuid, received boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare payment public.settlements%rowtype; actor uuid := auth.uid();
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into payment from public.settlements where household_id = target_household and id = target_settlement;
  if not found or payment.state <> 'sent' then raise exception 'This payment is no longer waiting for confirmation'; end if;
  if actor is distinct from payment.receiver_id and not private.is_household_member(target_household, true) then
    raise exception 'Only the person receiving the payment can confirm it';
  end if;
  if received then
    perform private.ensure_settlement_balances(target_household, payment.sender_id, payment.receiver_id, payment.amount_paise);
  end if;
  update public.settlements set state = case when received then 'completed' else 'cancelled' end, resolved_at = now()
    where id = target_settlement;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, case when received then 'settled' else 'payment_declined' end, target_settlement);
  perform private.notify_roommates(target_household, case when received then 'settled' else 'payment_declined' end,
    null, target_settlement, array[payment.sender_id], actor);
end;
$$;
revoke all on function public.report_payment(uuid, uuid, uuid, uuid, bigint), public.confirm_payment(uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.report_payment(uuid, uuid, uuid, uuid, bigint), public.confirm_payment(uuid, uuid, boolean) to authenticated;

-- A payment nobody has confirmed is also worth a nudge to the person who has to confirm it.
create or replace function private.send_payment_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, record_id, event_type)
  select payment.household_id,
    case when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end,
    payment.id, 'settlement_reminder'
  from public.settlements payment
  join public.household_members member on member.household_id = payment.household_id
    and member.user_id = case when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end
    and member.active
  where payment.state in ('requested', 'sent')
    and payment.created_at <= now() - interval '1 day' and payment.created_at > now() - interval '14 days'
  on conflict do nothing;
$$;

-- 3. Bills that repeat every month. A fixed amount becomes an expense on its due day. An amount that changes,
-- such as electricity, reminds the person who pays it to add the figure. Everyone gets a heads-up beforehand.
create table public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  name text not null check (char_length(trim(name)) between 2 and 100),
  category text not null check (char_length(trim(category)) between 2 and 60),
  amount_paise bigint check (amount_paise between 1 and 9007199254740991),
  payer_id uuid not null,
  due_day smallint not null check (due_day between 1 and 28),
  member_ids uuid[] not null check (cardinality(member_ids) between 1 and 6),
  active boolean not null default true,
  last_expense_period date,
  last_notice_period date,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (household_id, id),
  foreign key (household_id, payer_id) references public.household_members (household_id, user_id),
  foreign key (household_id, created_by) references public.household_members (household_id, user_id)
);
alter table public.recurring_bills enable row level security;
revoke all on public.recurring_bills from anon, authenticated;
grant select on public.recurring_bills to authenticated;
create policy bills_read on public.recurring_bills for select to authenticated using (private.is_household_member(household_id));

create function public.save_recurring_bill(
  target_household uuid, target_bill uuid, bill_name text, bill_category text, bill_amount bigint,
  bill_payer uuid, bill_due_day integer, bill_members uuid[], bill_active boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare zone text; local_day date; due date; saved uuid; chosen uuid[] := coalesce(bill_members, '{}'::uuid[]);
begin
  select time_zone into zone from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can manage recurring bills' using errcode = '42501';
  end if;
  if bill_due_day not between 1 and 28 then raise exception 'Choose a due day between 1 and 28'; end if;
  if cardinality(chosen) not between 1 and 6
    or (select count(distinct picked) from unnest(chosen) as picked) <> cardinality(chosen)
    or exists (select 1 from unnest(chosen) as picked where not exists (select 1 from public.household_members member
      where member.household_id = target_household and member.user_id = picked and member.active))
    or not exists (select 1 from public.household_members member where member.household_id = target_household
      and member.user_id = bill_payer and member.active) then
    raise exception 'Choose the roommates who share this bill and who pays it';
  end if;
  local_day := (now() at time zone zone)::date;
  due := make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill_due_day);
  if target_bill is null then
    -- A bill added after this month's due day starts next month, instead of creating a backdated expense.
    insert into public.recurring_bills (household_id, name, category, amount_paise, payer_id, due_day, member_ids, active,
      last_expense_period, last_notice_period, created_by)
    values (target_household, trim(bill_name), trim(bill_category), bill_amount, bill_payer, bill_due_day, chosen, bill_active,
      case when local_day >= due then date_trunc('month', local_day)::date end,
      case when local_day >= due - 2 then date_trunc('month', local_day)::date end, auth.uid())
    returning id into saved;
  else
    update public.recurring_bills set name = trim(bill_name), category = trim(bill_category), amount_paise = bill_amount,
      payer_id = bill_payer, due_day = bill_due_day, member_ids = chosen, active = bill_active
    where household_id = target_household and id = target_bill returning id into saved;
    if saved is null then raise exception 'This recurring bill no longer exists'; end if;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'bill_saved', saved);
  return saved;
end;
$$;

create function public.delete_recurring_bill(target_household uuid, target_bill uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can manage recurring bills' using errcode = '42501';
  end if;
  delete from public.recurring_bills where household_id = target_household and id = target_bill;
  if not found then raise exception 'This recurring bill no longer exists'; end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, auth.uid(), 'bill_deleted', target_bill);
end;
$$;
revoke all on function public.save_recurring_bill(uuid, uuid, text, text, bigint, uuid, integer, uuid[], boolean),
  public.delete_recurring_bill(uuid, uuid) from public, anon, authenticated;
grant execute on function public.save_recurring_bill(uuid, uuid, text, text, bigint, uuid, integer, uuid[], boolean),
  public.delete_recurring_bill(uuid, uuid) to authenticated;

-- Runs every hour, but only acts from 9am in the household's own time so nobody is woken by a reminder.
create function private.run_recurring_bills(run_at timestamptz default now())
returns integer language plpgsql security definer set search_path = '' as $$
declare
  bill record;
  local_day date;
  due date;
  next_due date;
  period date;
  sharing jsonb;
  handled integer := 0;
begin
  for bill in
    select bills.*, home.time_zone from public.recurring_bills bills
    join public.households home on home.id = bills.household_id
    where bills.active order by bills.household_id, bills.id
  loop
    continue when extract(hour from run_at at time zone bill.time_zone) < 9;
    local_day := (run_at at time zone bill.time_zone)::date;
    period := date_trunc('month', local_day)::date;
    due := make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day);
    next_due := case when local_day > due then (due + interval '1 month')::date else due end;

    if next_due - local_day <= 2 and bill.last_notice_period is distinct from date_trunc('month', next_due)::date then
      perform private.notify_roommates(bill.household_id, 'bill_upcoming', null, bill.id, bill.member_ids);
      update public.recurring_bills set last_notice_period = date_trunc('month', next_due)::date where id = bill.id;
      handled := handled + 1;
    end if;

    if local_day >= due and bill.last_expense_period is distinct from period then
      begin
        if bill.amount_paise is null then
          perform private.notify_roommates(bill.household_id, 'bill_due', null, bill.id, array[bill.payer_id]);
        else
          select jsonb_agg(jsonb_build_object('member_id', member.user_id, 'basis', 1)) into sharing
          from public.household_members member
          where member.household_id = bill.household_id and member.active and member.user_id = any(bill.member_ids);
          -- The expense is written as the person who pays the bill.
          perform set_config('request.jwt.claim.sub', bill.payer_id::text, true);
          perform private.write_expense(bill.household_id, gen_random_uuid(), null,
            left(bill.name, 100) || ' · ' || to_char(due, 'Mon YYYY'), bill.category, bill.amount_paise,
            bill.payer_id, due, 'equal', sharing, null);
          perform set_config('request.jwt.claim.sub', '', true);
        end if;
        update public.recurring_bills set last_expense_period = period where id = bill.id;
        handled := handled + 1;
      exception when others then
        -- One bill that cannot be created, for example because its payer left, must not stop the others.
        perform set_config('request.jwt.claim.sub', '', true);
      end;
    end if;
  end loop;
  return handled;
end;
$$;
revoke all on function private.run_recurring_bills(timestamptz) from public, anon, authenticated;
select cron.schedule('roommate-recurring-bills', '10 * * * *', $job$select private.run_recurring_bills();$job$);

-- Housekeeping stays out of roommates' activity feed.
drop policy activity_read on public.household_activity;
create policy activity_read on public.household_activity for select to authenticated using (
  private.is_household_member(household_id) and (
    private.is_household_member(household_id, true)
    or not (
      event_type in ('household_created', 'invitation_created', 'member_updated', 'settings_updated', 'template_created',
        'template_updated', 'template_deleted', 'task_cancelled', 'task_deleted', 'expense_category_updated',
        'bill_saved', 'bill_deleted')
      or (event_type = 'chore_assigned' and actor_id is not null and details ->> 'method' in ('manual', 'automatic'))
    )
  )
);

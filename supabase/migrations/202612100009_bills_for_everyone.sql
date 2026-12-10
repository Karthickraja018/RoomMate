-- A bill can be shared by "everyone", which includes roommates who join later. An empty list means everyone.
alter table public.recurring_bills drop constraint recurring_bills_member_ids_check;
alter table public.recurring_bills add check (cardinality(member_ids) between 0 and 6);

create or replace function public.save_recurring_bill(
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
  if cardinality(chosen) > 6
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

create or replace function private.run_recurring_bills(run_at timestamptz default now())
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
      perform private.notify_roommates(bill.household_id, 'bill_upcoming', null, bill.id,
        case when cardinality(bill.member_ids) = 0 then null else bill.member_ids end);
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
          where member.household_id = bill.household_id and member.active
            and (cardinality(bill.member_ids) = 0 or member.user_id = any(bill.member_ids));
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

create or replace function private.send_weekly_summaries(run_at timestamptz default now())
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
      where bill.household_id = home.id and bill.active
        and (cardinality(bill.member_ids) = 0 or member.user_id = any(bill.member_ids))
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

-- Keep existing households fully enabled. Each household can hide optional features without removing their data.
alter table public.households add column disabled_features text[] not null default '{}';
alter table public.households add constraint valid_disabled_features check (
  array_position(disabled_features, null) is null
  and disabled_features <@ array['groceries', 'expenses', 'board', 'contributions', 'availability']::text[]
);

create function private.household_feature_enabled(home uuid, feature text)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((select not (feature = any(disabled_features)) from public.households where id = home), false);
$$;
revoke all on function private.household_feature_enabled(uuid, text) from public, anon, authenticated;
grant execute on function private.household_feature_enabled(uuid, text) to authenticated;

create function public.set_household_features(target_household uuid, disabled text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  prior text[];
  zone text;
  local_day date;
begin
  select disabled_features, time_zone into prior, zone from public.households where id = target_household for update;
  if not private.is_household_member(target_household, true) then
    raise exception 'Only an active administrator can change household features' using errcode = '42501';
  end if;
  if disabled is null or array_position(disabled, null) is not null
    or not (disabled <@ array['groceries', 'expenses', 'board', 'contributions', 'availability']::text[]) then
    raise exception 'Choose valid household features' using errcode = '22023';
  end if;
  update public.households set disabled_features = array(select distinct feature from unnest(disabled) feature order by feature)
    where id = target_household;
  if 'expenses' = any(prior) and not ('expenses' = any(disabled)) then
    -- Skip bills that were due during the pause. Future due dates keep their existing schedules.
    local_day := (now() at time zone zone)::date;
    update public.recurring_bills set last_expense_period = date_trunc('month', local_day)::date
      where household_id = target_household and due_day < extract(day from local_day)
        and (last_expense_period is null or last_expense_period < date_trunc('month', local_day)::date);
  end if;
end;
$$;
revoke all on function public.set_household_features(uuid, text[]) from public, anon, authenticated;
grant execute on function public.set_household_features(uuid, text[]) to authenticated;

-- These records retain their original membership policies in addition to the feature policy.
do $$
declare item record;
begin
  for item in select * from (values
    ('groceries','grocery_items'), ('groceries','grocery_chores'), ('groceries','shopping_trips'), ('groceries','shopping_trip_items'),
    ('expenses','expenses'), ('expenses','expense_shares'), ('expenses','expense_revisions'),
    ('expenses','expense_categories'), ('expenses','settlements'), ('expenses','recurring_bills'),
    ('board','notices'), ('board','poll_options'), ('board','poll_votes'),
    ('contributions','contribution_awards'), ('availability','member_availability')
  ) as entries(feature, table_name)
  loop
    execute format('create policy enabled_feature_read on public.%I as restrictive for select to authenticated using (private.household_feature_enabled(household_id, %L))',
      item.table_name, item.feature);
  end loop;
end;
$$;

create function private.active_household_expenses_enabled()
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.household_members
    where user_id = (select auth.uid()) and active and private.household_feature_enabled(household_id, 'expenses'));
$$;
revoke all on function private.active_household_expenses_enabled() from public, anon, authenticated;
grant execute on function private.active_household_expenses_enabled() to authenticated;

create policy enabled_personal_expenses on public.personal_expenses as restrictive for all to authenticated
  using ((select private.active_household_expenses_enabled()));
create policy enabled_receipt_read on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'expense-receipts' or (select private.active_household_expenses_enabled()));
create policy enabled_receipt_upload on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'expense-receipts' or (select private.active_household_expenses_enabled()));

-- Existing workflow functions run as their owner. Guard their writes even when a browser has an older page open.
create function private.require_enabled_feature_write()
returns trigger language plpgsql set search_path = '' as $$
declare
  home uuid;
  disabled text[];
begin
  home := case when tg_op = 'DELETE' then old.household_id else new.household_id end;
  select disabled_features into disabled from public.households where id = home for share;
  if tg_argv[0] = any(disabled) then
    raise exception 'This household feature is turned off' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function private.require_enabled_feature_write() from public, anon, authenticated;

do $$
declare item record;
begin
  for item in select * from (values
    ('groceries','grocery_items'), ('groceries','shopping_trips'),
    ('expenses','expenses'), ('expenses','expense_categories'), ('expenses','settlements'), ('expenses','recurring_bills'),
    ('board','notices'), ('board','poll_votes'), ('availability','member_availability')
  ) as entries(feature, table_name)
  loop
    execute format('create trigger enabled_feature_write before insert or update or delete on public.%I for each row execute function private.require_enabled_feature_write(%L)',
      item.table_name, item.feature);
  end loop;
end;
$$;

create function private.feature_event_visible(home uuid, event text)
returns boolean language sql stable set search_path = '' as $$
  select case
    when starts_with(event, 'grocery_') then private.household_feature_enabled(home, 'groceries')
    when event ~ '^(expense_|settlement_|payment_|bill_)' or event in ('settled', 'weekly_summary')
      then private.household_feature_enabled(home, 'expenses')
    when starts_with(event, 'notice_') then private.household_feature_enabled(home, 'board')
    when starts_with(event, 'availability_') then private.household_feature_enabled(home, 'availability')
    else true
  end;
$$;
revoke all on function private.feature_event_visible(uuid, text) from public, anon, authenticated;
grant execute on function private.feature_event_visible(uuid, text) to authenticated;

create policy enabled_activity on public.household_activity as restrictive for select to authenticated
  using (private.feature_event_visible(household_id, event_type));
create policy enabled_notifications on public.chore_notifications as restrictive for select to authenticated
  using (private.feature_event_visible(household_id, event_type));

create or replace function public.read_chore_notifications(target_household uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_household_member(target_household) then
    raise exception 'An active household membership is required' using errcode = '42501';
  end if;
  update public.chore_notifications set read_at = now()
    where household_id = target_household and recipient_id = auth.uid() and read_at is null
      and private.feature_event_visible(target_household, event_type);
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) and not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households'
  ) then
    alter publication supabase_realtime add table public.households;
  end if;
end;
$$;

-- A household can keep using its shopping list without creating a ledger entry.
alter table public.shopping_trips alter column expense_id drop not null;
alter table public.shopping_trips drop constraint shopping_trips_total_paise_check;
alter table public.shopping_trips add constraint shopping_trips_total_paise_check check (
  (expense_id is null and total_paise = 0) or (expense_id is not null and total_paise between 1 and 9007199254740991)
);

create or replace function private.availability_at(target_household uuid, target_member uuid, at_time timestamptz)
returns text language sql stable set search_path = '' as $$
  select coalesce((
    select period.state from public.member_availability period
    where period.household_id = target_household and period.member_id = target_member
      and private.household_feature_enabled(target_household, 'availability')
      and period.cancelled_at is null and period.starts_at <= at_time
      and at_time < coalesce(least(period.ends_at, period.ended_early_at), 'infinity'::timestamptz)
    order by period.starts_at desc limit 1
  ), 'available');
$$;

create or replace function public.household_balances(target_household uuid)
returns table (member_id uuid, net_paise bigint) language sql stable security definer set search_path = '' as $$
  select * from private.household_net_balances(target_household) where private.is_household_member(target_household)
    and private.household_feature_enabled(target_household, 'expenses');
$$;

create or replace function public.save_grocery_item(
  home uuid, item uuid, item_name text, item_category text, item_quantity numeric,
  item_unit text, is_urgent boolean, item_notes text, estimated_cost bigint
) returns void language plpgsql security definer set search_path = '' as $$
declare saved_id uuid; actor uuid := auth.uid(); expenses_enabled boolean;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  expenses_enabled := private.household_feature_enabled(home, 'expenses');
  if item is null then
    insert into public.grocery_items (household_id, name, category, quantity, unit, urgent, notes, estimate_paise, created_by)
      values (home, trim(item_name), trim(item_category), item_quantity, trim(item_unit), is_urgent,
        coalesce(trim(item_notes), ''), case when expenses_enabled then estimated_cost end, actor) returning id into saved_id;
  else
    update public.grocery_items set name = trim(item_name), category = trim(item_category), quantity = item_quantity,
      unit = trim(item_unit), urgent = is_urgent, notes = coalesce(trim(item_notes), ''), estimate_paise = case when expenses_enabled then estimated_cost else estimate_paise end
      where household_id = home and id = item and state = 'pending' returning id into saved_id;
    if not found then raise exception 'This grocery item is already closed'; end if;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, case when item is null then 'grocery_added' else 'grocery_updated' end, saved_id);
  if item is null then perform private.notify_roommates(home, 'grocery_added', null, saved_id, null, actor); end if;
end;
$$;

create or replace function public.request_grocery_chore(home uuid, shopping_date date, due_time time)
returns void language plpgsql security definer set search_path = '' as $$
declare zone text; actor uuid := auth.uid(); new_task uuid; due timestamptz;
begin
  select time_zone into zone from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if not private.household_feature_enabled(home, 'groceries') then
    raise exception 'This household feature is turned off' using errcode = '42501';
  end if;
  due := (shopping_date + due_time) at time zone zone;
  if due is null or due < now() then raise exception 'Choose a future shopping deadline'; end if;
  if not exists (select 1 from public.grocery_items where household_id = home and state = 'pending') then
    raise exception 'Add groceries before requesting a shopper';
  end if;
  if exists (select 1 from public.grocery_chores work join public.tasks task on task.id = work.task_id
    where work.household_id = home and task.status not in ('cancelled', 'approved')
      and not exists (select 1 from public.shopping_trips trip where trip.task_id = work.task_id)) then
    raise exception 'This household already has an open shopping chore';
  end if;
  insert into public.tasks (household_id, name, description, category, effort_points, recurrence, scheduled_on, due_at, status)
    values (home, 'Buy household groceries', 'Use the shared grocery list and record the items you buy.',
      'Groceries', 4, 'ad_hoc', shopping_date, due, 'available') returning id into new_task;
  insert into public.grocery_chores (household_id, task_id, requested_by) values (home, new_task, actor);
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, 'grocery_chore_requested', new_task);
  perform private.notify_roommates(home, 'grocery_requested', new_task, null, null, actor);
end;
$$;

create or replace function public.claim_grocery_chore(home uuid, target_task uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chore public.tasks%rowtype; requester uuid; actor uuid := auth.uid(); checked_at timestamptz;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if not private.household_feature_enabled(home, 'groceries') then
    raise exception 'This household feature is turned off' using errcode = '42501';
  end if;
  select requested_by into requester from public.grocery_chores where household_id = home and task_id = target_task;
  select * into chore from public.tasks where household_id = home and id = target_task;
  if requester is null or requester = actor or chore.status <> 'available' or chore.assigned_to is not null
    or exists (select 1 from public.chore_replacements where household_id = home and task_id = target_task and status in ('open', 'escalated')) then
    raise exception 'This shopping chore is no longer available to you';
  end if;
  checked_at := clock_timestamp();
  if not private.can_take_chore(home, actor, checked_at, chore.due_at) then raise exception 'You are unavailable for this chore'; end if;
  perform private.record_chore_assignment(chore, actor, 'grocery_claim', actor, checked_at);
  update public.tasks set status = case when checked_at > due_at then 'overdue' else 'accepted' end
    where household_id = home and id = target_task;
  perform private.notify_roommates(home, 'grocery_assigned', target_task, null, array[requester], actor);
end;
$$;

create or replace function public.record_shopping_trip(
  home uuid, trip_id uuid, target_task uuid, shopping_date date, purchased_items jsonb,
  method text, beneficiaries jsonb, receipt text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  chore public.tasks%rowtype;
  selected integer;
  eligible integer;
  distinct_items integer;
  total numeric;
  shared_expense boolean;
  requester uuid;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if not private.household_feature_enabled(home, 'groceries') then
    raise exception 'This household feature is turned off' using errcode = '42501';
  end if;
  if exists (select 1 from public.shopping_trips where id = trip_id and household_id = home and buyer_id = actor) then return trip_id; end if;
  shared_expense := private.household_feature_enabled(home, 'expenses');
  if shared_expense and exists (select 1 from public.expenses where id = trip_id) then raise exception 'This trip identifier has already been used'; end if;
  select task.* into chore from public.grocery_chores work join public.tasks task on task.id = work.task_id
    where work.household_id = home and work.task_id = target_task;
  if not found or chore.assigned_to is distinct from actor or not private.chore_in_work(chore.status) then
    raise exception 'Only the assigned shopper can record this trip';
  end if;
  if exists (select 1 from public.shopping_trips where task_id = target_task) then raise exception 'This trip has already been recorded'; end if;
  if jsonb_typeof(purchased_items) is distinct from 'array' or jsonb_array_length(purchased_items) not between 1 and 100 then
    raise exception 'Select between one and 100 purchased items';
  end if;
  select count(*), count(distinct line.item_id), count(*) filter (where item.id is not null
    and line.actual_quantity > 0 and line.actual_quantity <= 999999999.999
    and (not shared_expense or line.price_paise >= 0)), sum(line.price_paise)
    into selected, distinct_items, eligible, total
  from jsonb_to_recordset(purchased_items) as line(item_id uuid, actual_quantity numeric, price_paise bigint)
  left join public.grocery_items item on item.id = line.item_id and item.household_id = home and item.state = 'pending';
  if eligible <> selected or distinct_items <> selected then raise exception 'Choose pending items with actual quantities and prices'; end if;
  if shared_expense then
    if total is null or total not between 1 and 9007199254740991 then raise exception 'Enter a valid positive shopping total'; end if;
    perform private.write_expense(home, trip_id, null, 'Household grocery trip', 'Groceries',
      total::bigint, actor, shopping_date, method, beneficiaries, receipt);
  end if;
  insert into public.shopping_trips (id, household_id, task_id, expense_id, buyer_id, purchased_on, total_paise)
    values (trip_id, home, target_task, case when shared_expense then trip_id end, actor, shopping_date,
      case when shared_expense then total::bigint else 0 end);
  insert into public.shopping_trip_items (household_id, trip_id, item_id, name, category, unit, actual_quantity, price_paise)
  select home, trip_id, item.id, item.name, item.category, item.unit, line.actual_quantity, case when shared_expense then line.price_paise else 0 end
  from jsonb_to_recordset(purchased_items) as line(item_id uuid, actual_quantity numeric, price_paise bigint)
  join public.grocery_items item on item.id = line.item_id and item.household_id = home;
  update public.grocery_items item set state = 'purchased'
    where item.household_id = home and item.id in (
      select line.item_id from jsonb_to_recordset(purchased_items) as line(item_id uuid));
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, 'grocery_purchased', trip_id);
  perform public.submit_chore(home, target_task, 'Shopping trip recorded with ' || selected || ' purchased items.', null);
  -- The expense already notifies the people who share it. Tell the requester the shopping is done.
  select requested_by into requester from public.grocery_chores where task_id = target_task;
  if requester is not null and requester <> actor then
    perform private.notify_one(home, 'grocery_purchased', target_task, trip_id, requester,
      private.display(actor) || ' finished the shopping: ' || selected || ' item' || case when selected = 1 then '' else 's' end
        || case when shared_expense then ', ' || private.rupees(total::bigint) else '' end || '.');
  end if;
  return trip_id;
end;
$$;

create or replace function private.require_shopping_record()
returns trigger language plpgsql set search_path = '' as $$
begin
  if private.household_feature_enabled(new.household_id, 'groceries')
    and exists (select 1 from public.grocery_chores where household_id = new.household_id and task_id = new.id)
    and not exists (select 1 from public.shopping_trips where household_id = new.household_id and task_id = new.id and buyer_id = new.assigned_to)
    and exists (select 1 from public.grocery_items where household_id = new.household_id and state = 'pending')
  then raise exception 'Record the shopping trip before submitting this chore'; end if;
  return new;
end;
$$;

create or replace function public.set_grocery_pick(home uuid, item uuid, is_picked boolean, bought_quantity numeric, spent_paise bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if not private.household_feature_enabled(home, 'groceries') then
    raise exception 'This household feature is turned off' using errcode = '42501';
  end if;
  if private.current_grocery_buyer(home) is distinct from actor then raise exception 'Only the assigned shopper can tick items'; end if;
  if is_picked and (bought_quantity is null or bought_quantity < 0.001 or bought_quantity > 999999999
    or spent_paise < 0 or spent_paise > 9007199254740991) then
    raise exception 'Enter a valid quantity and amount';
  end if;
  update public.grocery_items set
    picked_at = case when is_picked then coalesce(picked_at, now()) end,
    picked_quantity = case when is_picked then round(bought_quantity, 3) end,
    picked_price_paise = case
      when not is_picked then null
      when private.household_feature_enabled(home, 'expenses') then spent_paise
      else picked_price_paise
    end
  where household_id = home and id = item and state = 'pending';
  if not found then raise exception 'This grocery item is already closed'; end if;
end;
$$;

create or replace function public.current_grocery_work(home uuid)
returns table (task_id uuid, requested_by uuid, assignee uuid, status text, due_at timestamptz, replacement boolean)
language sql stable security definer set search_path = '' as $$
  select task.id, work.requested_by, task.assigned_to, task.status, task.due_at,
    exists (select 1 from public.chore_replacements offer where offer.task_id = task.id and offer.status in ('open', 'escalated'))
  from public.grocery_chores work join public.tasks task on task.household_id = work.household_id and task.id = work.task_id
  where work.household_id = home and private.is_household_member(home)
    and private.household_feature_enabled(home, 'groceries') and task.status not in ('approved', 'cancelled')
    and not exists (select 1 from public.shopping_trips trip where trip.task_id = task.id)
  order by task.created_at desc, task.id limit 1;
$$;

alter function public.household_report(uuid, text) set schema private;
alter function private.household_report(uuid, text) rename to household_report_data;
revoke all on function private.household_report_data(uuid, text) from public, anon, authenticated;

create function public.household_report(home uuid, period text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.is_household_member(home) and private.household_feature_enabled(home, 'contributions')
    then private.household_report_data(home, period) end;
$$;
revoke all on function public.household_report(uuid, text) from public, anon, authenticated;
grant execute on function public.household_report(uuid, text) to authenticated;

create or replace function public.household_activity_metrics(home uuid)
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
    'grocery_total', case when private.household_feature_enabled(home, 'groceries') then (select count(*) from public.grocery_items where household_id = home and state <> 'removed') end,
    'grocery_purchased', case when private.household_feature_enabled(home, 'groceries') then (select count(*) from public.grocery_items where household_id = home and state = 'purchased') end,
    'expenses', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.expenses where household_id = home) end,
    'reconciled', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.expenses expense where expense.household_id = home and expense.total_paise = (
      select sum(share.share_paise) from public.expense_shares share where share.expense_id = expense.id)) end,
    'participating', case when private.household_feature_enabled(home, 'contributions') then (select count(distinct member_id) from public.contribution_awards where household_id = home) end,
    'settled', case when private.household_feature_enabled(home, 'expenses') then (select count(*) from public.settlements where household_id = home and state = 'completed') end
  ) from calendar;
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
    where bills.active and not ('expenses' = any(home.disabled_features))
    order by bills.household_id, bills.id for update of home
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

create or replace function private.send_payment_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, record_id, event_type, message)
  select payment.household_id,
    case when payment.state = 'sent' then payment.receiver_id
      when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end,
    payment.id, 'settlement_reminder',
    case when payment.state = 'sent' then private.display(payment.sender_id) || ' says they paid you ' || private.rupees(payment.amount_paise) || '. Please confirm.'
      when payment.recorded_by = payment.sender_id then private.display(payment.sender_id) || ' said they would pay you ' || private.rupees(payment.amount_paise) || '. Confirm when you receive it.'
      else private.display(payment.receiver_id) || ' is waiting for your ' || private.rupees(payment.amount_paise) || ' payment.' end
  from public.settlements payment
  join public.household_members member on member.household_id = payment.household_id
    and member.user_id = case when payment.state = 'sent' then payment.receiver_id
      when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end
    and member.active
  where payment.state in ('requested', 'sent')
    and private.household_feature_enabled(payment.household_id, 'expenses')
    and payment.created_at <= now() - interval '1 day' and payment.created_at > now() - interval '14 days'
  on conflict do nothing;
$$;

alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared',
  'payment_sent', 'payment_declined', 'bill_upcoming', 'bill_due', 'weekly_summary', 'notice_posted', 'payment_cancelled', 'weekly_chore_summary'
));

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
  expenses_enabled boolean;
begin
  for home in select id, time_zone, last_weekly_summary, disabled_features from public.households order by id for update skip locked loop
    continue when extract(hour from run_at at time zone home.time_zone) < 9;
    local_day := (run_at at time zone home.time_zone)::date;
    continue when extract(isodow from local_day) <> 7 or home.last_weekly_summary = local_day;

    expenses_enabled := not ('expenses' = any(home.disabled_features));
    for member in select user_id from public.household_members where household_id = home.id and active loop
      if expenses_enabled then
        select net_paise into owed from private.household_net_balances(home.id) where member_id = member.user_id;
        select string_agg(bill.name, ', ' order by bill.due_day) into bills
        from public.recurring_bills bill
        where bill.household_id = home.id and bill.active
          and (cardinality(bill.member_ids) = 0 or member.user_id = any(bill.member_ids))
          and (case when make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) < local_day
            then make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) + interval '1 month'
            else make_date(extract(year from local_day)::int, extract(month from local_day)::int, bill.due_day) end)::date - local_day <= 7;

        money := case when coalesce(owed, 0) < 0 then 'You owe ' || private.rupees(-owed)
          when coalesce(owed, 0) > 0 then 'You are owed ' || private.rupees(owed) else 'You are all settled up' end;
      else
        money := null;
        bills := null;
      end if;
      select count(*) filter (where status = 'approved' and completed_at >= run_at - interval '7 days'),
        count(*) filter (where status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'rejected', 'overdue')
          and due_at >= run_at and due_at < run_at + interval '7 days'),
        count(*) filter (where status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'rejected', 'overdue') and due_at < run_at)
      into finished, coming, late
      from public.tasks where household_id = home.id and assigned_to = member.user_id;
      chores := finished || ' chore' || case when finished = 1 then '' else 's' end || ' done this week, ' || coming || ' coming up'
        || case when late > 0 then ', ' || late || ' overdue' else '' end;
      insert into public.chore_notifications (household_id, recipient_id, event_type, message)
        values (home.id, member.user_id, case when expenses_enabled then 'weekly_summary' else 'weekly_chore_summary' end,
          left(coalesce(money || '. ', '') || chores || coalesce('. Due soon: ' || bills, '') || '.', 400));
      sent := sent + 1;
    end loop;
    update public.households set last_weekly_summary = local_day where id = home.id;
  end loop;
  return sent;
end;
$$;

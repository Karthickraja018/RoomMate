-- Money notifications go only to the people involved, and each says what it means for that person.
create function private.display(person uuid)
returns text language sql stable set search_path = '' as $$
  select coalesce((select display_name from public.profiles where id = person), 'A roommate');
$$;

-- One notification with its own text, for one active roommate.
create function private.notify_one(
  target_household uuid, event text, related_task uuid, related_record uuid, recipient uuid, note text
) returns void language sql set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, task_id, record_id, event_type, message)
  select target_household, member.user_id, related_task, related_record, event, note
  from public.household_members member
  where member.household_id = target_household and member.user_id = recipient and member.active;
$$;

-- A new expense: tell the people who share it and the person who paid, and nobody else.
create function private.notify_expense(target_household uuid, target_expense uuid, actor uuid)
returns void language plpgsql set search_path = '' as $$
declare item public.expenses; person uuid; mine bigint; text_for text;
begin
  select * into item from public.expenses where household_id = target_household and id = target_expense;
  for person in
    select member_id from public.expense_shares where household_id = target_household and expense_id = target_expense
    union select item.payer_id
  loop
    continue when person = actor;
    select coalesce(sum(share_paise), 0) into mine from public.expense_shares
      where household_id = target_household and expense_id = target_expense and member_id = person;
    if person = item.payer_id then
      text_for := private.display(actor) || ' added ' || item.description || ' (' || private.rupees(item.total_paise) || '), paid by you. '
        || case when item.total_paise - mine > 0 then 'You are owed ' || private.rupees(item.total_paise - mine) || '.' else 'Nobody owes you for it.' end;
    elsif mine > 0 then
      text_for := case when actor = item.payer_id then private.display(actor) || ' paid ' else private.display(actor) || ' added ' end
        || private.rupees(item.total_paise) || ' for ' || item.description
        || case when actor = item.payer_id then '' else ', paid by ' || private.display(item.payer_id) end
        || '. Your share: ' || private.rupees(mine) || '.';
    else
      continue;
    end if;
    perform private.notify_one(target_household, 'expense_added', null, target_expense, person, text_for);
  end loop;
end;
$$;

create or replace function private.write_expense(
  target_household uuid, target_expense uuid, expected_revision integer, expense_description text,
  expense_category text, amount_paise bigint, payer uuid, purchase_day date,
  method text, beneficiaries jsonb, attachment text
) returns uuid language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
  previous public.expenses%rowtype;
  existing boolean;
  participants integer;
  distinct_participants integer;
  invalid_entries integer;
  weights numeric;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into previous from public.expenses where household_id = target_household and id = target_expense;
  existing := found;
  if existing and expected_revision is null and previous.created_by = actor then return previous.id; end if;
  if existing and (actor not in (previous.created_by, previous.payer_id) and not private.is_household_member(target_household, true)) then
    raise exception 'Only the creator, payer, or administrator can edit this expense';
  end if;
  if (existing and expected_revision is distinct from previous.revision) or (not existing and expected_revision is not null) then
    raise exception 'This expense changed. Reload it before editing';
  end if;
  if not exists (select 1 from public.household_members member
    where member.household_id = target_household and member.user_id = payer and (member.active or member.user_id = previous.payer_id)) then
    raise exception 'Choose a payer from this household';
  end if;
  if attachment is not null and attachment is distinct from previous.receipt_path
    and (not private.can_access_household_upload(attachment, true) or (storage.foldername(attachment))[1] <> target_household::text
      or not exists (select 1 from storage.objects where bucket_id = 'expense-receipts' and name = attachment)) then
    raise exception 'Choose a receipt uploaded for this household';
  end if;
  if amount_paise is null or amount_paise not between 1 and 9007199254740991 or method is null
    or method not in ('equal', 'selected', 'consumption', 'custom', 'percentage') then
    raise exception 'Enter a valid amount and split method';
  end if;
  if jsonb_typeof(beneficiaries) is distinct from 'array' or jsonb_array_length(beneficiaries) not between 1 and 6 then
    raise exception 'Choose between one and six beneficiaries';
  end if;
  select count(*), count(distinct entry.member_id),
    count(*) filter (where member.user_id is null or entry.basis is null or entry.basis < 0
      or (method = 'consumption' and entry.basis = 0)),
    sum(case when method in ('equal', 'selected') then 1 else entry.basis end)
  into participants, distinct_participants, invalid_entries, weights
  from jsonb_to_recordset(beneficiaries) as entry(member_id uuid, basis bigint)
  left join public.household_members member on member.household_id = target_household and member.user_id = entry.member_id
    and (member.active or exists (select 1 from public.expense_shares share
      where share.expense_id = target_expense and share.member_id = member.user_id));
  if participants <> distinct_participants or invalid_entries > 0 then
    raise exception 'Choose distinct eligible beneficiaries with valid shares';
  end if;
  if method = 'percentage' and weights <> 10000 then raise exception using message = 'Percentages must add up to 100%'; end if;
  if method = 'custom' and weights <> amount_paise then raise exception 'Custom shares must add up to the expense total'; end if;
  if weights is null or weights <= 0 then raise exception 'Enter a positive total for the shares'; end if;

  if existing then
    insert into public.expense_revisions (household_id, expense_id, revision, actor_id, snapshot)
      select target_household, target_expense, previous.revision, actor,
        to_jsonb(previous) || jsonb_build_object('shares', jsonb_agg(to_jsonb(share) order by share.member_id))
      from public.expense_shares share where share.expense_id = target_expense;
    update public.expenses set description = trim(expense_description), category = trim(expense_category),
      total_paise = amount_paise, payer_id = payer, purchased_on = purchase_day, split_method = method,
      receipt_path = coalesce(attachment, previous.receipt_path), revision = revision + 1, updated_at = now()
      where household_id = target_household and id = target_expense;
    delete from public.expense_shares where household_id = target_household and expense_id = target_expense;
  else
    insert into public.expenses (household_id, id, description, category, total_paise, payer_id, purchased_on,
      split_method, receipt_path, created_by)
    values (target_household, target_expense, trim(expense_description), trim(expense_category), amount_paise, payer,
      purchase_day, method, attachment, actor);
  end if;
  with parts as (
    select entry.member_id, case when method in ('equal', 'selected') then 1 else entry.basis end as basis
      from jsonb_to_recordset(beneficiaries) as entry(member_id uuid, basis bigint)
  ), quotients as (
    select *, div(amount_paise::numeric * basis, weights) as amount_floor,
      mod(amount_paise::numeric * basis, weights) as remainder
      from parts
  )
  insert into public.expense_shares (household_id, expense_id, member_id, basis, share_paise)
  select target_household, target_expense, member_id, basis,
    amount_floor::bigint + case when row_number() over (order by remainder desc, member_id)
      <= amount_paise - sum(amount_floor) over () then 1 else 0 end
  from quotients;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, case when existing then 'expense_updated' else 'expense_created' end, target_expense);
  if not existing then perform private.notify_expense(target_household, target_expense, actor); end if;
  return target_expense;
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
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if exists (select 1 from public.shopping_trips where id = trip_id and household_id = home and buyer_id = actor) then return trip_id; end if;
  if exists (select 1 from public.expenses where id = trip_id) then raise exception 'This trip identifier has already been used'; end if;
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
    and line.actual_quantity > 0 and line.actual_quantity <= 999999999.999 and line.price_paise >= 0), sum(line.price_paise)
    into selected, distinct_items, eligible, total
  from jsonb_to_recordset(purchased_items) as line(item_id uuid, actual_quantity numeric, price_paise bigint)
  left join public.grocery_items item on item.id = line.item_id and item.household_id = home and item.state = 'pending';
  if eligible <> selected or distinct_items <> selected then raise exception 'Choose pending items with actual quantities and prices'; end if;
  if total is null or total not between 1 and 9007199254740991 then raise exception 'Enter a valid positive shopping total'; end if;

  perform private.write_expense(home, trip_id, null, 'Household grocery trip', 'Groceries',
    total::bigint, actor, shopping_date, method, beneficiaries, receipt);
  insert into public.shopping_trips (id, household_id, task_id, expense_id, buyer_id, purchased_on, total_paise)
    values (trip_id, home, target_task, trip_id, actor, shopping_date, total::bigint);
  insert into public.shopping_trip_items (household_id, trip_id, item_id, name, category, unit, actual_quantity, price_paise)
  select home, trip_id, item.id, item.name, item.category, item.unit, line.actual_quantity, line.price_paise
  from jsonb_to_recordset(purchased_items) as line(item_id uuid, actual_quantity numeric, price_paise bigint)
  join public.grocery_items item on item.id = line.item_id and item.household_id = home;
  update public.grocery_items item set state = 'purchased'
    where item.household_id = home and item.id in (
      select line.item_id from jsonb_to_recordset(purchased_items) as line(item_id uuid));
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, 'grocery_purchased', trip_id);
  perform public.submit_chore(home, target_task, 'Shopping trip recorded with ' || selected || ' purchased items.', null);
  -- The people sharing the cost already hear about it through the expense. The roommate who asked for the shopping is told it is done.
  if (select requested_by from public.grocery_chores where task_id = target_task) is distinct from actor then
    perform private.notify_one(home, 'grocery_purchased', target_task, trip_id,
      (select requested_by from public.grocery_chores where task_id = target_task),
      private.display(actor) || ' finished the shopping: ' || selected || ' item' || case when selected = 1 then '' else 's' end
        || ', ' || private.rupees(total::bigint) || '.');
  end if;
  return trip_id;
end;
$$;

create or replace function public.record_settlement(
  target_household uuid, target_settlement uuid, sender uuid, receiver uuid, amount bigint, request_only boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); event text;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  if actor is distinct from sender and actor is distinct from receiver and not private.is_household_member(target_household, true) then
    raise exception 'Only a participant or administrator can record this settlement';
  end if;
  if exists (select 1 from public.settlements where id = target_settlement and household_id = target_household and recorded_by = actor) then return; end if;
  perform private.ensure_settlement_balances(target_household, sender, receiver, amount);
  event := case when request_only then 'settlement_requested' else 'settled' end;
  insert into public.settlements (id, household_id, sender_id, receiver_id, amount_paise, recorded_by, state, resolved_at)
    values (target_settlement, target_household, sender, receiver, amount, actor,
      case when request_only then 'requested' else 'completed' end, case when not request_only then now() end);
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, event, target_settlement);
  if request_only then
    perform private.notify_one(target_household, event, null, target_settlement, case when actor = receiver then sender else receiver end,
      case when actor = receiver then private.display(receiver) || ' asked you to pay ' || private.rupees(amount) || '.'
        else private.display(sender) || ' says they will pay you ' || private.rupees(amount) || '.' end);
  else
    if receiver is distinct from actor then perform private.notify_one(target_household, event, null, target_settlement, receiver, private.display(sender) || ' paid you ' || private.rupees(amount) || '.'); end if;
    if sender is distinct from actor then perform private.notify_one(target_household, event, null, target_settlement, sender, 'Your ' || private.rupees(amount) || ' payment to ' || private.display(receiver) || ' was recorded.'); end if;
  end if;
end;
$$;

create or replace function public.resolve_settlement(target_household uuid, target_settlement uuid, paid boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare payment public.settlements%rowtype; actor uuid := auth.uid(); event text;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into payment from public.settlements where household_id = target_household and id = target_settlement;
  if not found or payment.state <> 'requested' then raise exception 'This settlement request is closed'; end if;
  if actor not in (payment.sender_id, payment.receiver_id, payment.recorded_by)
    and not private.is_household_member(target_household, true) then
    raise exception 'Only a participant or administrator can resolve this settlement';
  end if;
  if paid then perform private.ensure_settlement_balances(target_household, payment.sender_id, payment.receiver_id, payment.amount_paise); end if;
  event := case when paid then 'settled' else 'settlement_cancelled' end;
  update public.settlements set state = case when paid then 'completed' else 'cancelled' end, resolved_at = now()
    where id = target_settlement;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, event, target_settlement);
  if paid then
    if payment.receiver_id is distinct from actor then
      perform private.notify_one(target_household, event, null, target_settlement, payment.receiver_id,
        private.display(payment.sender_id) || ' paid you ' || private.rupees(payment.amount_paise) || '.');
    end if;
    if payment.sender_id is distinct from actor then
      perform private.notify_one(target_household, event, null, target_settlement, payment.sender_id,
        'Your ' || private.rupees(payment.amount_paise) || ' payment to ' || private.display(payment.receiver_id) || ' was recorded.');
    end if;
  end if;
end;
$$;

create or replace function public.report_payment(target_household uuid, target_settlement uuid, sender uuid, receiver uuid, amount bigint)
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
  perform private.notify_one(target_household, 'payment_sent', null, target_settlement, receiver,
    private.display(sender) || ' says they paid you ' || private.rupees(amount) || '. Please confirm.');
end;
$$;

create or replace function public.confirm_payment(target_household uuid, target_settlement uuid, received boolean)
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
  perform private.notify_one(target_household, case when received then 'settled' else 'payment_declined' end, null, target_settlement, payment.sender_id,
    case when received then private.display(payment.receiver_id) || ' confirmed your ' || private.rupees(payment.amount_paise) || ' payment.'
      else private.display(payment.receiver_id) || ' says they did not receive your ' || private.rupees(payment.amount_paise) || ' payment.' end);
end;
$$;

-- Payment reminders say which payment is waiting and what is needed.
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
    and payment.created_at <= now() - interval '1 day' and payment.created_at > now() - interval '14 days'
  on conflict do nothing;
$$;

revoke all on function private.display(uuid), private.notify_one(uuid, text, uuid, uuid, uuid, text),
  private.notify_expense(uuid, uuid, uuid) from public, anon, authenticated;

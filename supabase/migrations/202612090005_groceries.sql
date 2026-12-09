create table public.grocery_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  name text not null check (char_length(trim(name)) between 2 and 100),
  category text not null check (char_length(trim(category)) between 2 and 60),
  quantity numeric(12,3) not null check (quantity > 0),
  unit text not null check (char_length(trim(unit)) between 1 and 24),
  urgent boolean not null default false,
  notes text not null default '' check (char_length(notes) <= 350),
  estimate_paise bigint check (estimate_paise between 0 and 9007199254740991),
  state text not null default 'pending' check (state in ('pending', 'purchased', 'removed')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (household_id, id),
  foreign key (household_id, created_by) references public.household_members
);
create index groceries_household_state on public.grocery_items (household_id, state, urgent desc, created_at desc);

create table public.grocery_chores (
  task_id uuid primary key,
  household_id uuid not null,
  requested_by uuid not null,
  unique (household_id, task_id),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, requested_by) references public.household_members
);

create table public.shopping_trips (
  id uuid primary key,
  household_id uuid not null,
  task_id uuid not null unique,
  expense_id uuid not null unique,
  buyer_id uuid not null,
  purchased_on date not null,
  total_paise bigint not null check (total_paise between 1 and 9007199254740991),
  created_at timestamptz not null default now(),
  unique (household_id, id),
  foreign key (household_id, task_id) references public.grocery_chores (household_id, task_id),
  foreign key (household_id, expense_id) references public.expenses (household_id, id),
  foreign key (household_id, buyer_id) references public.household_members
);

create table public.shopping_trip_items (
  household_id uuid not null,
  trip_id uuid not null,
  item_id uuid not null unique,
  name text not null,
  category text not null,
  unit text not null,
  actual_quantity numeric(12,3) not null check (actual_quantity > 0),
  price_paise bigint not null check (price_paise between 0 and 9007199254740991),
  primary key (trip_id, item_id),
  foreign key (household_id, trip_id) references public.shopping_trips (household_id, id),
  foreign key (household_id, item_id) references public.grocery_items (household_id, id)
);

alter table public.grocery_items enable row level security;
alter table public.grocery_chores enable row level security;
alter table public.shopping_trips enable row level security;
alter table public.shopping_trip_items enable row level security;
revoke all on public.grocery_items, public.grocery_chores, public.shopping_trips, public.shopping_trip_items from anon, authenticated;
grant select on public.grocery_items, public.grocery_chores, public.shopping_trips, public.shopping_trip_items to authenticated;
create policy groceries_read on public.grocery_items for select to authenticated using (private.is_household_member(household_id));
create policy grocery_work_read on public.grocery_chores for select to authenticated using (private.is_household_member(household_id));
create policy shopping_trip_read on public.shopping_trips for select to authenticated using (private.is_household_member(household_id));
create policy shopping_trip_item_read on public.shopping_trip_items for select to authenticated using (private.is_household_member(household_id));

create function public.save_grocery_item(
  home uuid, item uuid, item_name text, item_category text, item_quantity numeric,
  item_unit text, is_urgent boolean, item_notes text, estimated_cost bigint
) returns void language plpgsql security definer set search_path = '' as $$
declare saved_id uuid; actor uuid := auth.uid();
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if item is null then
    insert into public.grocery_items (household_id, name, category, quantity, unit, urgent, notes, estimate_paise, created_by)
      values (home, trim(item_name), trim(item_category), item_quantity, trim(item_unit), is_urgent,
        coalesce(trim(item_notes), ''), estimated_cost, actor) returning id into saved_id;
  else
    update public.grocery_items set name = trim(item_name), category = trim(item_category), quantity = item_quantity,
      unit = trim(item_unit), urgent = is_urgent, notes = coalesce(trim(item_notes), ''), estimate_paise = estimated_cost
      where household_id = home and id = item and state = 'pending' returning id into saved_id;
    if not found then raise exception 'This grocery item is already closed'; end if;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, case when item is null then 'grocery_added' else 'grocery_updated' end, saved_id);
  if item is null then perform private.notify_roommates(home, 'grocery_added', null, saved_id, null, actor); end if;
end;
$$;

create function public.remove_grocery_item(home uuid, item uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  update public.grocery_items set state = 'removed' where household_id = home and id = item and state = 'pending';
  if not found then raise exception 'This grocery item is already closed'; end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, auth.uid(), 'grocery_removed', item);
end;
$$;

create function public.request_grocery_chore(home uuid, shopping_date date, due_time time)
returns void language plpgsql security definer set search_path = '' as $$
declare zone text; actor uuid := auth.uid(); new_task uuid; due timestamptz;
begin
  select time_zone into zone from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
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

create function public.claim_grocery_chore(home uuid, target_task uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chore public.tasks%rowtype; requester uuid; actor uuid := auth.uid(); checked_at timestamptz;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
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

create function public.record_shopping_trip(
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
  perform private.notify_roommates(home, 'grocery_purchased', target_task, trip_id, null, actor);
  return trip_id;
end;
$$;

create function private.protect_trip_expense()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.shopping_trips trip where trip.household_id = old.household_id and trip.expense_id = old.id
      and (trip.total_paise <> new.total_paise or trip.purchased_on <> new.purchased_on or trip.buyer_id <> new.payer_id)
  ) then raise exception 'The total, buyer, and date come from the linked shopping trip'; end if;
  return new;
end;
$$;
create trigger shopping_expense_preserves_purchase
before update of total_paise, purchased_on, payer_id on public.expenses for each row execute function private.protect_trip_expense();

create function private.require_shopping_record()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.grocery_chores where household_id = new.household_id and task_id = new.id)
    and not exists (select 1 from public.shopping_trips where household_id = new.household_id and task_id = new.id and buyer_id = new.assigned_to)
  then raise exception 'Record the shopping trip before submitting this chore'; end if;
  return new;
end;
$$;
create trigger verify_trip_before_submission before update of status on public.tasks
for each row when (new.status = 'submitted' and old.status is distinct from new.status)
execute function private.require_shopping_record();

-- Once the trip is recorded, review and rework stay with the shopper who actually bought the items.
create function private.protect_recorded_shopper()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.shopping_trips where household_id = new.household_id and task_id = new.id) then
    raise exception 'The shopper owns this recorded trip';
  end if;
  return new;
end;
$$;
create trigger preserve_shopper_after_purchase before update of assigned_to on public.tasks
for each row when (new.assigned_to is distinct from old.assigned_to)
execute function private.protect_recorded_shopper();

create function private.prevent_purchased_chore_swap()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.shopping_trips where household_id = new.household_id and task_id = new.task_id) then
    raise exception 'The shopper owns this recorded trip';
  end if;
  return new;
end;
$$;
create trigger preserve_purchased_chore before insert on public.chore_swaps
for each row execute function private.prevent_purchased_chore_swap();

create or replace function private.open_chore_replacements(target_household uuid, target_member uuid, checked_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare chore public.tasks%rowtype; response_minutes integer;
begin
  select household.replacement_minutes into response_minutes from public.households household where id = target_household;
  for chore in
    select task.* from public.tasks task
    join public.household_members previous_member
      on previous_member.household_id = task.household_id and previous_member.user_id = task.assigned_to
    where task.household_id = target_household and (target_member is null or task.assigned_to = target_member)
      and private.chore_in_work(task.status)
      and not exists (select 1 from public.shopping_trips trip where trip.household_id = target_household and trip.task_id = task.id)
      and (not previous_member.active or
        private.availability_at(target_household, task.assigned_to, greatest(checked_at, task.due_at)) <> 'available')
    order by task.due_at, task.id
  loop
    insert into public.chore_replacements (household_id, task_id, previous_assignee, expires_at)
      values (target_household, chore.id, chore.assigned_to, checked_at + make_interval(mins => response_minutes));
    update public.tasks set assigned_to = null, status = 'available'
      where household_id = target_household and id = chore.id;
    insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
      values (target_household, auth.uid(), 'chore_replacement_opened', chore.id,
        jsonb_build_object('previous_assignee', chore.assigned_to));
    perform private.notify_roommates(target_household, 'replacement_open', chore.id, null,
      array(select member.user_id from public.household_members member
        where member.household_id = target_household and member.active and member.user_id <> chore.assigned_to
          and private.can_take_chore(target_household, member.user_id, checked_at, chore.due_at)));
  end loop;
end;
$$;

revoke all on function private.protect_trip_expense(), private.require_shopping_record(),
  private.protect_recorded_shopper(), private.prevent_purchased_chore_swap() from public, anon, authenticated;
revoke all on function public.save_grocery_item(uuid, uuid, text, text, numeric, text, boolean, text, bigint),
  public.remove_grocery_item(uuid, uuid), public.request_grocery_chore(uuid, date, time), public.claim_grocery_chore(uuid, uuid),
  public.record_shopping_trip(uuid, uuid, uuid, date, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.save_grocery_item(uuid, uuid, text, text, numeric, text, boolean, text, bigint),
  public.remove_grocery_item(uuid, uuid), public.request_grocery_chore(uuid, date, time), public.claim_grocery_chore(uuid, uuid),
  public.record_shopping_trip(uuid, uuid, uuid, date, jsonb, text, jsonb, text) to authenticated;

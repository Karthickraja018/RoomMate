-- Cooks list what a meal needs, a daily buyer picks it up, and ticked items go straight into an expense.

-- 1. A recurring chore in the Groceries category is a standing shopping duty, so the person on turn is the buyer.
alter table public.grocery_chores alter column requested_by drop not null;

create function private.mark_recurring_grocery_chore()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.grocery_chores (household_id, task_id, requested_by) values (new.household_id, new.id, null)
    on conflict do nothing;
  return new;
end;
$$;
create trigger recurring_grocery_chore after insert on public.tasks
for each row when (new.template_id is not null and lower(trim(new.category)) = 'groceries')
execute function private.mark_recurring_grocery_chore();
revoke all on function private.mark_recurring_grocery_chore() from public, anon, authenticated;

insert into public.grocery_chores (household_id, task_id, requested_by)
select household_id, id, null from public.tasks
where template_id is not null and lower(trim(category)) = 'groceries' and status not in ('approved', 'cancelled')
on conflict do nothing;

-- A daily buyer with nothing on the list has nothing to record, so they can finish without a trip.
create or replace function private.require_shopping_record()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.grocery_chores where household_id = new.household_id and task_id = new.id)
    and not exists (select 1 from public.shopping_trips where household_id = new.household_id and task_id = new.id and buyer_id = new.assigned_to)
    and exists (select 1 from public.grocery_items where household_id = new.household_id and state = 'pending')
  then raise exception 'Record the shopping trip before submitting this chore'; end if;
  return new;
end;
$$;

-- 2. What the cook asked for, and what the buyer has put in the basket.
alter table public.grocery_items
  add column requested_for_task uuid,
  add column picked_at timestamptz,
  add column picked_quantity numeric(12,3) check (picked_quantity > 0),
  add column picked_price_paise bigint check (picked_price_paise between 0 and 9007199254740991),
  add foreign key (household_id, requested_for_task) references public.tasks (household_id, id);
create index groceries_for_task on public.grocery_items (household_id, requested_for_task) where requested_for_task is not null;

alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared'
));

-- Whoever is currently on a shopping chore.
create function private.current_grocery_buyer(home uuid)
returns uuid language sql stable set search_path = '' as $$
  select task.assigned_to
  from public.grocery_chores work join public.tasks task on task.household_id = work.household_id and task.id = work.task_id
  where work.household_id = home and task.assigned_to is not null and private.chore_in_work(task.status)
    and not exists (select 1 from public.shopping_trips trip where trip.task_id = task.id)
  order by task.created_at desc, task.id limit 1;
$$;
revoke all on function private.current_grocery_buyer(uuid) from public, anon, authenticated;

create function public.request_chore_groceries(home uuid, target_task uuid, wanted jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  chore public.tasks%rowtype;
  buyer uuid;
  selected integer;
  valid integer;
  added integer;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  select * into chore from public.tasks where household_id = home and id = target_task;
  if not found or lower(trim(chore.category)) <> 'cooking' or chore.status in ('cancelled', 'approved')
    or (chore.assigned_to is distinct from actor and not private.is_household_member(home, true)) then
    raise exception 'Only the cook can list groceries for this chore';
  end if;
  if jsonb_typeof(wanted) is distinct from 'array' or jsonb_array_length(wanted) not between 1 and 30 then
    raise exception 'List between one and 30 groceries';
  end if;
  select count(*), count(*) filter (where char_length(trim(line.name)) between 2 and 100
      and line.quantity between 0.001 and 999999999 and char_length(trim(line.unit)) between 1 and 24)
    into selected, valid
  from jsonb_to_recordset(wanted) as line(name text, quantity numeric, unit text, urgent boolean);
  if valid <> selected then raise exception 'Check the grocery names, quantities and units'; end if;

  insert into public.grocery_items (household_id, name, category, quantity, unit, urgent, created_by, requested_for_task)
  select distinct on (lower(trim(line.name))) home, trim(line.name), 'Cooking essentials', round(line.quantity, 3), trim(line.unit),
    coalesce(line.urgent, false), actor, target_task
  from jsonb_to_recordset(wanted) as line(name text, quantity numeric, unit text, urgent boolean)
  where not exists (select 1 from public.grocery_items existing where existing.household_id = home
    and existing.requested_for_task = target_task and existing.state = 'pending'
    and lower(existing.name) = lower(trim(line.name)));
  get diagnostics added = row_count;
  if added = 0 then return 0; end if;

  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, actor, 'grocery_list_shared', target_task);
  -- The buyer on duty gets the list. With nobody on duty, everyone is told so a roommate can pick it up.
  buyer := private.current_grocery_buyer(home);
  perform private.notify_roommates(home, 'grocery_list_shared', target_task, target_task,
    case when buyer is null then null else array[buyer] end, actor);
  return added;
end;
$$;

create function public.set_grocery_pick(home uuid, item uuid, is_picked boolean, bought_quantity numeric, spent_paise bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'An active household membership is required'; end if;
  if private.current_grocery_buyer(home) is distinct from actor then raise exception 'Only the assigned shopper can tick items'; end if;
  if is_picked and (bought_quantity is null or bought_quantity < 0.001 or bought_quantity > 999999999
    or spent_paise < 0 or spent_paise > 9007199254740991) then
    raise exception 'Enter a valid quantity and amount';
  end if;
  update public.grocery_items set
    picked_at = case when is_picked then coalesce(picked_at, now()) end,
    picked_quantity = case when is_picked then round(bought_quantity, 3) end,
    picked_price_paise = case when is_picked then spent_paise end
  where household_id = home and id = item and state = 'pending';
  if not found then raise exception 'This grocery item is already closed'; end if;
end;
$$;

revoke all on function public.request_chore_groceries(uuid, uuid, jsonb), public.set_grocery_pick(uuid, uuid, boolean, numeric, bigint)
  from public, anon, authenticated;
grant execute on function public.request_chore_groceries(uuid, uuid, jsonb), public.set_grocery_pick(uuid, uuid, boolean, numeric, bigint)
  to authenticated;

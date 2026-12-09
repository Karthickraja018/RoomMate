create table public.expenses (
  id uuid primary key,
  household_id uuid not null,
  description text not null check (char_length(trim(description)) between 2 and 150),
  category text not null check (char_length(trim(category)) between 2 and 60),
  total_paise bigint not null check (total_paise between 1 and 9007199254740991),
  payer_id uuid not null,
  purchased_on date not null,
  split_method text not null check (split_method in ('equal', 'selected', 'consumption', 'custom', 'percentage')),
  receipt_path text,
  created_by uuid not null,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, id),
  foreign key (household_id, payer_id) references public.household_members,
  foreign key (household_id, created_by) references public.household_members
);
create index expenses_household_date on public.expenses (household_id, purchased_on desc, id);

create table public.expense_shares (
  household_id uuid not null,
  expense_id uuid not null,
  member_id uuid not null,
  basis bigint not null check (basis >= 0),
  share_paise bigint not null check (share_paise >= 0),
  primary key (expense_id, member_id),
  foreign key (household_id, expense_id) references public.expenses (household_id, id),
  foreign key (household_id, member_id) references public.household_members
);
create index expense_shares_household_member on public.expense_shares (household_id, member_id);

create table public.expense_revisions (
  household_id uuid not null,
  expense_id uuid not null,
  revision integer not null,
  actor_id uuid not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  primary key (expense_id, revision),
  foreign key (household_id, expense_id) references public.expenses (household_id, id),
  foreign key (household_id, actor_id) references public.household_members
);

create table public.settlements (
  id uuid primary key,
  household_id uuid not null,
  sender_id uuid not null,
  receiver_id uuid not null,
  amount_paise bigint not null check (amount_paise between 1 and 9007199254740991),
  recorded_by uuid not null,
  state text not null check (state in ('requested', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (sender_id <> receiver_id),
  foreign key (household_id, sender_id) references public.household_members,
  foreign key (household_id, receiver_id) references public.household_members,
  foreign key (household_id, recorded_by) references public.household_members
);
create index settlements_household on public.settlements (household_id, created_at desc);

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households,
  name text not null check (char_length(trim(name)) between 2 and 60),
  category_key text generated always as (lower(trim(name))) stored,
  enabled boolean not null default true,
  unique (household_id, category_key)
);

alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.expense_revisions enable row level security;
alter table public.settlements enable row level security;
alter table public.expense_categories enable row level security;
revoke all on public.expenses, public.expense_shares, public.expense_revisions, public.settlements, public.expense_categories from anon, authenticated;
grant select on public.expenses, public.expense_shares, public.expense_revisions, public.settlements, public.expense_categories to authenticated;
create policy expense_read on public.expenses for select to authenticated using (private.is_household_member(household_id));
create policy expense_share_read on public.expense_shares for select to authenticated using (private.is_household_member(household_id));
create policy expense_revision_read on public.expense_revisions for select to authenticated using (private.is_household_member(household_id));
create policy settlement_read on public.settlements for select to authenticated using (private.is_household_member(household_id));
create policy expense_categories_read on public.expense_categories for select to authenticated using (private.is_household_member(household_id));

create function public.save_expense_category(home uuid, category_name text, category_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare saved_id uuid;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home, true) then raise exception 'Only an administrator can manage expense categories'; end if;
  insert into public.expense_categories (household_id, name, enabled) values (home, trim(category_name), category_enabled)
  on conflict (household_id, category_key) do update set name = excluded.name, enabled = excluded.enabled
  returning id into saved_id;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (home, auth.uid(), 'expense_category_updated', saved_id);
end;
$$;
revoke all on function public.save_expense_category(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.save_expense_category(uuid, text, boolean) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('expense-receipts', 'expense-receipts', false, 3000000, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy receipt_read on storage.objects for select to authenticated
  using (bucket_id = 'expense-receipts' and private.can_access_household_upload(name, false));
create policy receipt_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'expense-receipts' and private.can_access_household_upload(name, true));
create policy receipt_remove_unused on storage.objects for delete to authenticated
  using (bucket_id = 'expense-receipts' and private.can_access_household_upload(name, true)
    and not exists (select 1 from public.expenses expense where expense.receipt_path = storage.objects.name)
    and not exists (select 1 from public.expense_revisions revision where revision.snapshot->>'receipt_path' = storage.objects.name));

create function private.write_expense(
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
  if not existing then perform private.notify_roommates(target_household, 'expense_added', null, target_expense, null, actor); end if;
  return target_expense;
end;
$$;

create function public.save_household_expense(
  target_household uuid, target_expense uuid, expected_revision integer, expense_description text,
  expense_category text, amount_paise bigint, payer uuid, purchase_day date,
  method text, beneficiaries jsonb, attachment text
) returns uuid language sql security definer set search_path = '' as $$
  select private.write_expense(target_household, target_expense, expected_revision, expense_description,
    expense_category, amount_paise, payer, purchase_day, method, beneficiaries, attachment);
$$;

create function private.household_net_balances(target_household uuid)
returns table (member_id uuid, net_paise bigint) language sql stable set search_path = '' as $$
  with changes as (
    select payer_id as member_id, total_paise as delta from public.expenses where household_id = target_household
    union all select member_id, -share_paise from public.expense_shares where household_id = target_household
    union all select sender_id, amount_paise from public.settlements where household_id = target_household and state = 'completed'
    union all select receiver_id, -amount_paise from public.settlements where household_id = target_household and state = 'completed'
  )
  select member.user_id, coalesce(sum(changes.delta), 0)::bigint
  from public.household_members member left join changes on changes.member_id = member.user_id
  where member.household_id = target_household group by member.user_id;
$$;

create function public.household_balances(target_household uuid)
returns table (member_id uuid, net_paise bigint) language sql stable security definer set search_path = '' as $$
  select * from private.household_net_balances(target_household) where private.is_household_member(target_household);
$$;

create function private.ensure_settlement_balances(home uuid, sender uuid, receiver uuid, amount bigint)
returns void language plpgsql set search_path = '' as $$
declare debit bigint; credit bigint;
begin
  select max(net_paise) filter (where member_id = sender), max(net_paise) filter (where member_id = receiver)
    into debit, credit from private.household_net_balances(home);
  if amount is null or amount < 1 or sender is null or receiver is null or sender = receiver
    or debit is null or credit is null or amount > least(-debit, credit) then
    raise exception 'The payment exceeds the outstanding payable or receivable balance';
  end if;
end;
$$;

create function public.record_settlement(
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
  perform private.notify_roommates(target_household, event, null, target_settlement, array[sender, receiver], actor);
end;
$$;

create function public.resolve_settlement(target_household uuid, target_settlement uuid, paid boolean)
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
  if paid then perform private.notify_roommates(target_household, event, null, target_settlement,
    array[payment.sender_id, payment.receiver_id], actor); end if;
end;
$$;

revoke all on function private.write_expense(uuid, uuid, integer, text, text, bigint, uuid, date, text, jsonb, text),
  private.household_net_balances(uuid), private.ensure_settlement_balances(uuid, uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.save_household_expense(uuid, uuid, integer, text, text, bigint, uuid, date, text, jsonb, text),
  public.household_balances(uuid), public.record_settlement(uuid, uuid, uuid, uuid, bigint, boolean),
  public.resolve_settlement(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.save_household_expense(uuid, uuid, integer, text, text, bigint, uuid, date, text, jsonb, text),
  public.household_balances(uuid), public.record_settlement(uuid, uuid, uuid, uuid, bigint, boolean),
  public.resolve_settlement(uuid, uuid, boolean) to authenticated;

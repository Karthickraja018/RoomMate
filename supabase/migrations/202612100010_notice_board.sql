-- A shared notice board: short announcements and quick polls, so flat decisions happen in one place.
create table public.notices (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  author_id uuid not null,
  kind text not null check (kind in ('note', 'poll')),
  body text not null check (char_length(trim(body)) between 2 and 500),
  pinned boolean not null default false,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (household_id, id),
  foreign key (household_id, author_id) references public.household_members
);
create index notices_household_date on public.notices (household_id, pinned desc, created_at desc);

create table public.poll_options (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  notice_id uuid not null,
  label text not null check (char_length(trim(label)) between 1 and 80),
  position smallint not null,
  unique (notice_id, id),
  unique (notice_id, position),
  foreign key (household_id, notice_id) references public.notices (household_id, id) on delete cascade
);

create table public.poll_votes (
  notice_id uuid not null,
  household_id uuid not null,
  voter_id uuid not null,
  option_id uuid not null,
  voted_at timestamptz not null default now(),
  primary key (notice_id, voter_id),
  foreign key (notice_id, option_id) references public.poll_options (notice_id, id) on delete cascade,
  foreign key (household_id, voter_id) references public.household_members
);

alter table public.notices enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
revoke all on public.notices, public.poll_options, public.poll_votes from anon, authenticated;
grant select on public.notices, public.poll_options, public.poll_votes to authenticated;
create policy notices_read on public.notices for select to authenticated using (private.is_household_member(household_id));
create policy poll_options_read on public.poll_options for select to authenticated using (private.is_household_member(household_id));
create policy poll_votes_read on public.poll_votes for select to authenticated using (private.is_household_member(household_id));

alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared',
  'payment_sent', 'payment_declined', 'bill_upcoming', 'bill_due', 'weekly_summary', 'notice_posted'
));

-- Posts a note, or a poll with two to six options. Everyone else in the household is told.
create function public.post_notice(home uuid, notice_kind text, notice_body text, choices text[], pin boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); saved uuid; labels text[]; index integer;
begin
  perform 1 from public.households where id = home for update;
  if not private.is_household_member(home) then raise exception 'You are not a member of this household'; end if;
  if notice_kind not in ('note', 'poll') then raise exception 'Choose a note or a poll'; end if;
  if char_length(trim(coalesce(notice_body, ''))) not between 2 and 500 then raise exception 'Write between 2 and 500 characters'; end if;
  if pin and not private.is_household_member(home, true) then raise exception 'Only an administrator can pin a notice'; end if;
  if notice_kind = 'poll' then
    select coalesce(array_agg(trim(choice)), '{}') into labels from unnest(coalesce(choices, '{}')) choice where trim(choice) <> '';
    if cardinality(labels) not between 2 and 6 or (select count(distinct lower(label)) from unnest(labels) label) <> cardinality(labels)
      or exists (select 1 from unnest(labels) label where char_length(label) > 80) then
      raise exception 'A poll needs two to six different options';
    end if;
  end if;
  insert into public.notices (household_id, author_id, kind, body, pinned)
    values (home, actor, notice_kind, trim(notice_body), pin) returning id into saved;
  if notice_kind = 'poll' then
    for index in 1..cardinality(labels) loop
      insert into public.poll_options (household_id, notice_id, label, position) values (home, saved, labels[index], index);
    end loop;
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (home, actor, 'notice_posted', saved, jsonb_build_object('kind', notice_kind));
  perform private.notify_roommates(home, 'notice_posted', null, saved, null, actor);
  return saved;
end;
$$;

-- One vote each, which can be changed until the poll is closed.
create function public.vote_poll(home uuid, target_notice uuid, chosen uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); notice public.notices;
begin
  if not private.is_household_member(home) then raise exception 'You are not a member of this household'; end if;
  select * into notice from public.notices where household_id = home and id = target_notice for update;
  if not found or notice.kind <> 'poll' then raise exception 'This poll does not exist'; end if;
  if notice.closed_at is not null then raise exception 'This poll is closed'; end if;
  if not exists (select 1 from public.poll_options where notice_id = target_notice and id = chosen) then raise exception 'Choose one of the options'; end if;
  insert into public.poll_votes (notice_id, household_id, voter_id, option_id) values (target_notice, home, actor, chosen)
    on conflict (notice_id, voter_id) do update set option_id = excluded.option_id, voted_at = now();
end;
$$;

-- The author or an administrator can close a poll, pin or unpin a notice, or delete it.
create function public.manage_notice(home uuid, target_notice uuid, operation text)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); notice public.notices; admin boolean := private.is_household_member(home, true);
begin
  if not private.is_household_member(home) then raise exception 'You are not a member of this household'; end if;
  select * into notice from public.notices where household_id = home and id = target_notice for update;
  if not found then raise exception 'This notice does not exist'; end if;
  if operation in ('pin', 'unpin') then
    if not admin then raise exception 'Only an administrator can pin a notice'; end if;
    update public.notices set pinned = (operation = 'pin') where id = target_notice;
  elsif notice.author_id <> actor and not admin then
    raise exception 'Only the author or an administrator can change this notice';
  elsif operation = 'close' then
    update public.notices set closed_at = coalesce(closed_at, now()) where id = target_notice;
  elsif operation = 'delete' then
    delete from public.household_activity where household_id = home and record_id = target_notice;
    delete from public.chore_notifications where household_id = home and record_id = target_notice;
    delete from public.notices where id = target_notice;
  else
    raise exception 'Choose a valid action';
  end if;
end;
$$;

revoke all on function public.post_notice(uuid, text, text, text[], boolean), public.vote_poll(uuid, uuid, uuid),
  public.manage_notice(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.post_notice(uuid, text, text, text[], boolean), public.vote_poll(uuid, uuid, uuid),
  public.manage_notice(uuid, uuid, text) to authenticated;

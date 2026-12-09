alter table public.chore_assignments drop constraint chore_assignments_method_check;
alter table public.chore_assignments add check (method in (
  'automatic', 'manual', 'replacement_claim', 'replacement_fallback', 'swap', 'grocery_claim'
));

alter table public.chore_notifications alter column task_id drop not null;
alter table public.chore_notifications add column record_id uuid;
alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled'
));

create function private.notify_roommates(
  target_household uuid, event text, related_task uuid default null, related_record uuid default null,
  recipients uuid[] default null, exclude_member uuid default null
) returns void language sql set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, task_id, record_id, event_type)
  select target_household, member.user_id, related_task, related_record, event
  from public.household_members member
  where member.household_id = target_household and member.active
    and (recipients is null or member.user_id = any(recipients))
    and member.user_id is distinct from exclude_member;
$$;

create table public.chore_swaps (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  task_id uuid not null,
  requested_by uuid not null,
  requested_from uuid not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'closed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (requested_by <> requested_from),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, requested_by) references public.household_members,
  foreign key (household_id, requested_from) references public.household_members
);
create unique index one_pending_swap on public.chore_swaps (household_id, task_id) where status = 'pending';

create table public.chore_submissions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null,
  task_id uuid not null,
  submitted_by uuid not null,
  round integer not null check (round > 0),
  notes text not null default '' check (char_length(notes) <= 1000),
  evidence_path text,
  verification_mode text not null check (verification_mode in ('single', 'majority')),
  state text not null default 'pending' check (state in ('pending', 'approved', 'rejected')),
  submitted_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (household_id, id),
  unique (task_id, round),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, submitted_by) references public.household_members
);
create unique index one_pending_submission on public.chore_submissions (task_id) where state = 'pending';
create unique index chore_submission_evidence on public.chore_submissions (evidence_path) where evidence_path is not null;

create table public.chore_votes (
  household_id uuid not null,
  submission_id uuid not null,
  reviewer_id uuid not null,
  decision text not null check (decision in ('approve', 'reject')),
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  primary key (submission_id, reviewer_id),
  check (decision <> 'reject' or nullif(trim(reason), '') is not null),
  foreign key (household_id, submission_id) references public.chore_submissions (household_id, id),
  foreign key (household_id, reviewer_id) references public.household_members
);

create table public.contribution_awards (
  task_id uuid primary key,
  household_id uuid not null,
  submission_id uuid not null unique,
  member_id uuid not null,
  category text not null,
  points integer not null check (points between 1 and 100),
  awarded_at timestamptz not null default now(),
  foreign key (household_id, task_id) references public.tasks (household_id, id),
  foreign key (household_id, submission_id) references public.chore_submissions (household_id, id),
  foreign key (household_id, member_id) references public.household_members
);
create index contribution_awards_household_date on public.contribution_awards (household_id, awarded_at desc);

alter table public.chore_swaps enable row level security;
alter table public.chore_submissions enable row level security;
alter table public.chore_votes enable row level security;
alter table public.contribution_awards enable row level security;
revoke all on public.chore_swaps, public.chore_submissions, public.chore_votes, public.contribution_awards from anon, authenticated;
grant select on public.chore_swaps, public.chore_submissions, public.chore_votes, public.contribution_awards to authenticated;
create policy swap_read on public.chore_swaps for select to authenticated using (private.is_household_member(household_id));
create policy submission_read on public.chore_submissions for select to authenticated using (private.is_household_member(household_id));
create policy vote_read on public.chore_votes for select to authenticated using (private.is_household_member(household_id));
create policy award_read on public.contribution_awards for select to authenticated using (private.is_household_member(household_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chore-evidence', 'chore-evidence', false, 3000000, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create function private.can_access_household_upload(object_name text, own_upload boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select cardinality(storage.foldername(object_name)) = 2
    and (not own_upload or (storage.foldername(object_name))[2] = auth.uid()::text)
    and exists (select 1 from public.household_members member where member.active
      and member.user_id = auth.uid() and member.household_id::text = (storage.foldername(object_name))[1]);
$$;
revoke all on function private.can_access_household_upload(text, boolean) from public, anon, authenticated;
grant execute on function private.can_access_household_upload(text, boolean) to authenticated;

create policy chore_evidence_select on storage.objects for select to authenticated
  using (bucket_id = 'chore-evidence' and private.can_access_household_upload(name, false));
create policy chore_evidence_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'chore-evidence' and private.can_access_household_upload(name, true));

create function private.chore_in_work(status text)
returns boolean language sql immutable set search_path = '' as $$
  select status in ('assigned', 'accepted', 'in_progress', 'reassigned', 'overdue', 'rejected');
$$;

create function public.request_chore_swap(target_household uuid, target_task uuid, proposed_assignee uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare chore public.tasks%rowtype; actor uuid := auth.uid(); new_swap uuid;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into chore from public.tasks where household_id = target_household and id = target_task;
  if not found or chore.assigned_to is distinct from actor or not private.chore_in_work(chore.status) then
    raise exception 'Only your unfinished chores can be swapped';
  end if;
  if proposed_assignee is null or proposed_assignee = actor
    or not private.can_take_chore(target_household, proposed_assignee, clock_timestamp(), chore.due_at) then
    raise exception 'Choose an available roommate';
  end if;
  if exists (select 1 from public.chore_swaps where task_id = target_task and status = 'pending') then
    raise exception 'This chore already has an open swap';
  end if;
  insert into public.chore_swaps (household_id, task_id, requested_by, requested_from)
    values (target_household, target_task, actor, proposed_assignee) returning id into new_swap;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, actor, 'chore_swap_requested', target_task, jsonb_build_object('recipient', proposed_assignee));
  perform private.notify_roommates(target_household, 'swap_requested', target_task, new_swap, array[proposed_assignee]);
end;
$$;

create function public.resolve_chore_swap(target_household uuid, target_swap uuid, accept_swap boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare offer public.chore_swaps%rowtype; chore public.tasks%rowtype; actor uuid := auth.uid(); checked_at timestamptz;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into offer from public.chore_swaps where household_id = target_household and id = target_swap;
  if not found or offer.status <> 'pending' or accept_swap is null or
    (actor <> offer.requested_from and (actor <> offer.requested_by or accept_swap)) then
    raise exception 'You cannot respond to this swap';
  end if;
  checked_at := clock_timestamp();
  select * into chore from public.tasks where household_id = target_household and id = offer.task_id;
  if not found or chore.assigned_to is distinct from offer.requested_by or not private.chore_in_work(chore.status) then
    raise exception 'This swap is no longer available';
  end if;
  if accept_swap and not private.can_take_chore(target_household, actor, checked_at, chore.due_at) then
    raise exception 'You are unavailable for this chore';
  end if;
  update public.chore_swaps set resolved_at = checked_at, status = case
    when accept_swap then 'accepted' when actor = offer.requested_by then 'closed' else 'declined' end
    where id = offer.id;
  if accept_swap then perform private.record_chore_assignment(chore, actor, 'swap', actor, checked_at); end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, case when accept_swap then 'chore_swap_accepted'
      when actor = offer.requested_by then 'chore_swap_withdrawn' else 'chore_swap_declined' end, chore.id);
  perform private.notify_roommates(target_household,
    case when accept_swap then 'swap_accepted' when actor = offer.requested_by then 'swap_closed' else 'swap_declined' end,
    chore.id, offer.id, array[offer.requested_by, offer.requested_from], actor);
end;
$$;

create function private.close_outdated_swaps()
returns trigger language plpgsql set search_path = '' as $$
declare closed_swap public.chore_swaps%rowtype;
begin
  for closed_swap in
    update public.chore_swaps set status = 'closed', resolved_at = clock_timestamp()
    where household_id = new.household_id and task_id = new.id and status = 'pending'
    returning *
  loop
    insert into public.household_activity (household_id, actor_id, event_type, record_id)
      values (new.household_id, auth.uid(), 'chore_swap_closed', new.id);
    perform private.notify_roommates(new.household_id, 'swap_closed', new.id, closed_swap.id,
      array[closed_swap.requested_by, closed_swap.requested_from]);
  end loop;
  return new;
end;
$$;
create trigger chore_change_closes_swaps after update of status, assigned_to on public.tasks
for each row when (new.assigned_to is distinct from old.assigned_to
  or (new.status is distinct from old.status and new.status in ('submitted', 'cancelled', 'approved')))
execute function private.close_outdated_swaps();

create function public.advance_chore(target_household uuid, target_task uuid, next_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  update public.tasks set status = next_status
    where household_id = target_household and id = target_task and assigned_to = auth.uid()
      and ((next_status = 'accepted' and status in ('assigned', 'reassigned'))
        or (next_status = 'in_progress' and status in ('assigned', 'accepted', 'reassigned', 'overdue', 'rejected')));
  if not found then raise exception 'This chore cannot move to that status'; end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, auth.uid(), 'chore_progress_updated', target_task, jsonb_build_object('status', next_status));
end;
$$;

create function public.submit_chore(target_household uuid, target_task uuid, completion_notes text, photo_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare chore public.tasks%rowtype; actor uuid := auth.uid(); mode text; next_round integer; submission uuid;
begin
  select verification_mode into mode from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into chore from public.tasks where household_id = target_household and id = target_task;
  if not found or chore.assigned_to is distinct from actor or not private.chore_in_work(chore.status) then
    raise exception 'Only the assigned roommate can submit this chore';
  end if;
  if chore.evidence_required and photo_path is null then raise exception 'This chore needs a completion photo'; end if;
  if photo_path is not null and (not private.can_access_household_upload(photo_path, true)
      or (storage.foldername(photo_path))[1] <> target_household::text
      or not exists (select 1 from storage.objects where bucket_id = 'chore-evidence' and name = photo_path)) then
    raise exception 'Choose a photo uploaded for this household';
  end if;
  select coalesce(max(round), 0) + 1 into next_round from public.chore_submissions where task_id = target_task;
  insert into public.chore_submissions (household_id, task_id, submitted_by, round, notes, evidence_path, verification_mode)
    values (target_household, target_task, actor, next_round, coalesce(trim(completion_notes), ''), photo_path, mode)
    returning id into submission;
  update public.tasks set status = 'submitted' where household_id = target_household and id = target_task;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, actor, 'chore_submitted', target_task, jsonb_build_object('round', next_round));
  perform private.notify_roommates(target_household, 'review_requested', target_task, submission, null, actor);
end;
$$;

create policy chore_evidence_remove_unused on storage.objects for delete to authenticated
  using (bucket_id = 'chore-evidence' and private.can_access_household_upload(name, true)
    and not exists (select 1 from public.chore_submissions submission where submission.evidence_path = storage.objects.name));

create function public.vote_on_chore(target_household uuid, target_submission uuid, verdict text, rejection_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  submission public.chore_submissions%rowtype;
  chore public.tasks%rowtype;
  eligible integer;
  yes_votes integer;
  no_votes integer;
  needed integer;
  outcome text := 'pending';
  decided_at timestamptz;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into submission from public.chore_submissions where household_id = target_household and id = target_submission;
  if not found or submission.state <> 'pending' then raise exception 'This review is closed'; end if;
  if submission.submitted_by = actor then raise exception 'You cannot review your own submission'; end if;
  select * into chore from public.tasks where household_id = target_household and id = submission.task_id;
  if not found or chore.status <> 'submitted' or chore.assigned_to is distinct from submission.submitted_by then
    raise exception 'This review is closed';
  end if;
  if verdict is null or verdict not in ('approve', 'reject') then raise exception 'Choose a review decision'; end if;
  if verdict = 'reject' and nullif(trim(rejection_reason), '') is null then raise exception 'Explain why the chore needs rework'; end if;
  insert into public.chore_votes (household_id, submission_id, reviewer_id, decision, reason)
    values (target_household, target_submission, actor, verdict, case when verdict = 'reject' then trim(rejection_reason) end)
    on conflict (submission_id, reviewer_id) do nothing;
  if not found then raise exception 'You have already reviewed this submission'; end if;
  select count(*), count(*) filter (where vote.decision = 'approve'), count(*) filter (where vote.decision = 'reject')
    into eligible, yes_votes, no_votes
  from public.household_members member
  left join public.chore_votes vote on vote.submission_id = target_submission and vote.reviewer_id = member.user_id
  where member.household_id = target_household and member.active and member.user_id <> submission.submitted_by;
  needed := case when submission.verification_mode = 'single' then 1 else (eligible / 2) + 1 end;
  if yes_votes >= needed then outcome := 'approved';
  elsif no_votes >= (case when submission.verification_mode = 'single' then 1 else eligible - needed + 1 end) then outcome := 'rejected';
  end if;
  if outcome <> 'pending' then
    decided_at := clock_timestamp();
    update public.chore_submissions set state = outcome, resolved_at = decided_at where id = target_submission;
    update public.tasks set status = outcome, completed_at = case when outcome = 'approved' then decided_at end
      where household_id = target_household and id = chore.id;
    if outcome = 'approved' then
      insert into public.contribution_awards (task_id, household_id, submission_id, member_id, category, points, awarded_at)
        values (chore.id, target_household, target_submission, submission.submitted_by, chore.category, chore.effort_points, decided_at);
    end if;
    perform private.notify_roommates(target_household, 'review_' || outcome, chore.id, target_submission, array[submission.submitted_by]);
  end if;
  insert into public.household_activity (household_id, actor_id, event_type, record_id, details)
    values (target_household, actor, 'chore_reviewed', chore.id,
      jsonb_build_object('round', submission.round, 'decision', verdict, 'outcome', outcome));
  return outcome;
end;
$$;

revoke all on function private.notify_roommates(uuid, text, uuid, uuid, uuid[], uuid),
  private.chore_in_work(text), private.close_outdated_swaps() from public, anon, authenticated;
revoke all on function public.request_chore_swap(uuid, uuid, uuid), public.resolve_chore_swap(uuid, uuid, boolean),
  public.advance_chore(uuid, uuid, text), public.submit_chore(uuid, uuid, text, text),
  public.vote_on_chore(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.request_chore_swap(uuid, uuid, uuid), public.resolve_chore_swap(uuid, uuid, boolean),
  public.advance_chore(uuid, uuid, text), public.submit_chore(uuid, uuid, text, text),
  public.vote_on_chore(uuid, uuid, text, text) to authenticated;

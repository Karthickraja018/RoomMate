alter table public.household_invitations add column recipient_email_hash bytea;

create function public.create_email_invitation(target_household uuid, email_address text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  recipient text := lower(btrim(email_address));
  code text;
  household_name text;
begin
  if recipient is null or length(recipient) > 254
    or recipient !~ '^[^[:space:]@,<>]+@[^[:space:]@,<>]+[.][^[:space:]@,<>]+$' then
    raise exception 'Enter a valid email address';
  end if;

  code := public.create_invitation(target_household);
  update public.household_invitations
    set recipient_email_hash = sha256(convert_to(recipient, 'UTF8'))
    where token_hash = sha256(convert_to(code, 'UTF8'));
  select name into household_name from public.households where id = target_household;
  return jsonb_build_object('code', code, 'household_name', household_name);
end;
$$;

revoke all on function public.create_email_invitation(uuid, text) from public, anon, authenticated;
grant execute on function public.create_email_invitation(uuid, text) to authenticated;

create or replace function public.join_household(invite_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); invite public.household_invitations%rowtype;
begin
  if actor is null then raise exception 'Sign in to join a household' using errcode = '42501'; end if;
  perform 1 from public.profiles where id = actor for update;
  select * into invite from public.household_invitations where token_hash = sha256(convert_to(invite_code, 'UTF8'));
  if not found then raise exception 'This invitation is invalid or expired'; end if;

  perform 1 from public.households where id = invite.household_id for update;
  select * into invite from public.household_invitations where id = invite.id for update;
  if invite.recipient_email_hash is not null and not exists (
    select 1 from auth.users
    where id = actor and email_confirmed_at is not null
      and sha256(convert_to(lower(btrim(email)), 'UTF8')) = invite.recipient_email_hash
  ) then
    raise exception 'Sign in with the verified email address that received this invitation';
  end if;
  if exists (select 1 from public.household_members
    where household_id = invite.household_id and user_id = actor and active) then
    return invite.household_id;
  end if;
  if invite.redeemed_at is not null or invite.expires_at <= now() or not exists (
    select 1 from public.household_members where household_id = invite.household_id and user_id = invite.created_by and active and role = 'admin'
  ) then
    raise exception 'This invitation is invalid or expired';
  end if;
  if exists (select 1 from public.household_members where user_id = actor and active) then
    raise exception 'You already belong to a household';
  end if;
  if (select count(*) from public.household_members where household_id = invite.household_id and active) >= 6 then
    raise exception 'This household already has six active members';
  end if;
  insert into public.household_members (household_id, user_id) values (invite.household_id, actor)
    on conflict (household_id, user_id) do update set active = true, role = 'member';
  update public.household_invitations set redeemed_by = actor, redeemed_at = now() where id = invite.id;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (invite.household_id, actor, 'member_joined', actor);
  return invite.household_id;
end;
$$;

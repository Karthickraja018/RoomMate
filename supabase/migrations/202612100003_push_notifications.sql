-- Notifications that appear outside the app. Every update already becomes a row in chore_notifications.
-- Devices subscribe with Web Push, and a database trigger asks the application to deliver new rows.

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end;
$$;

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 20 and 2048 and endpoint like 'https://%'),
  p256dh text not null check (length(p256dh) between 20 and 200),
  auth text not null check (length(auth) between 10 and 100),
  user_agent text check (length(user_agent) <= 300),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select on public.push_subscriptions to authenticated;
create policy own_push_subscriptions_read on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));

-- A device belongs to whoever is signed in on it, so saving an endpoint always moves it to the caller.
create function public.save_push_subscription(device_endpoint text, device_p256dh text, device_auth text, device_agent text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to turn on notifications' using errcode = '42501'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
    values (auth.uid(), device_endpoint, device_p256dh, device_auth, left(device_agent, 300))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, user_agent = excluded.user_agent;
end;
$$;

create function public.remove_push_subscription(device_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = device_endpoint and user_id = auth.uid();
$$;

revoke all on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text)
  from public, anon, authenticated;
grant execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text) to authenticated;

-- Rows that have been handed to the delivery route.
alter table public.chore_notifications add column pushed_at timestamptz;
update public.chore_notifications set pushed_at = now();
create index chore_notifications_unpushed on public.chore_notifications (created_at) where pushed_at is null;

-- Where the delivery route lives. An administrator fills this in once per environment, for example:
--   insert into private.push_settings (url, secret)
--   values ('https://your-app.example/api/push/dispatch', '<the same value as PUSH_DISPATCH_SECRET>');
create table private.push_settings (
  only_row boolean primary key default true check (only_row),
  url text not null check (url ~ '^https?://'),
  secret text not null check (length(secret) >= 16)
);
revoke all on private.push_settings from public, anon, authenticated;

create function private.ping_push_dispatcher(only_if_overdue boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare settings private.push_settings%rowtype;
begin
  select * into settings from private.push_settings;
  if not found then return; end if;
  if only_if_overdue and not exists (
    select 1 from public.chore_notifications
    where pushed_at is null and created_at > now() - interval '1 day' and created_at < now() - interval '45 seconds'
  ) then return; end if;
  begin
    perform net.http_post(
      url := settings.url, body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || settings.secret)
    );
  exception when others then
    -- Delivery is best effort. A missing extension or a bad address must never block the update itself.
    null;
  end;
end;
$$;

create function private.push_on_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.ping_push_dispatcher();
  return null;
end;
$$;

create trigger push_new_notifications after insert on public.chore_notifications
for each statement execute function private.push_on_notification();

revoke all on function private.ping_push_dispatcher(boolean), private.push_on_notification() from public, anon, authenticated;

-- Retry anything the first attempt missed, for example while the application was restarting.
select cron.schedule('roommate-push-catch-up', '* * * * *', $job$select private.ping_push_dispatcher(true);$job$);

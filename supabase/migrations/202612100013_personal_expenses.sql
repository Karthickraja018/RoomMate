-- Private spending. Only the person who added a row can read or change it. It is not part of any balance,
-- notification or activity feed, and not even a household administrator can see it.
create table public.personal_expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  description text not null check (char_length(trim(description)) between 2 and 150),
  category text not null check (char_length(trim(category)) between 2 and 60),
  amount_paise bigint not null check (amount_paise between 1 and 9007199254740991),
  spent_on date not null,
  created_at timestamptz not null default now()
);
create index personal_expenses_owner_date on public.personal_expenses (owner_id, spent_on desc, created_at desc);

alter table public.personal_expenses enable row level security;
revoke all on public.personal_expenses from anon, authenticated;
grant select, insert, update, delete on public.personal_expenses to authenticated;
create policy personal_read on public.personal_expenses for select to authenticated using (owner_id = (select auth.uid()));
create policy personal_add on public.personal_expenses for insert to authenticated with check (owner_id = (select auth.uid()));
create policy personal_edit on public.personal_expenses for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy personal_remove on public.personal_expenses for delete to authenticated using (owner_id = (select auth.uid()));

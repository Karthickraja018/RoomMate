import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/202612060001_households.sql", import.meta.url), "utf8");
const choreMigration = await readFile(new URL("../supabase/migrations/202612060002_chores.sql", import.meta.url), "utf8");
const migrationDirectory = new URL("../supabase/migrations/", import.meta.url);
const ids = Array.from({ length: 9 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
const [admin, outsider, newcomer, memberFour, memberFive, memberSix, memberSeven, secondAdmin] = ids;

async function database(t, withDomain = false) {
  const sql = new PGlite();
  t.after(() => sql.close());
  await sql.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
  `);
  await sql.exec(migration);
  await sql.exec(choreMigration);
  if (withDomain) {
    await sql.exec(`
      create schema cron;
      create function cron.schedule(job text, schedule text, command text) returns bigint language sql as $$ select 1::bigint $$;
      create schema net;
      create table net.calls (url text, body jsonb, headers jsonb);
      create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
        timeout_milliseconds integer default 5000) returns bigint language sql as
      $$ insert into net.calls values (url, body, headers); select 1::bigint $$;
      create schema storage;
      create table storage.buckets (
        id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (bucket_id text not null, name text not null, primary key (bucket_id, name));
      create function storage.foldername(object_name text) returns text[] language sql immutable as $$
        select paths[1:cardinality(paths) - 1] from (select string_to_array(object_name, '/') as paths) parts
      $$;
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant select, insert, delete on storage.objects to authenticated;
    `);
    const domain = (await readdir(migrationDirectory)).filter((file) => /^(20261209|20261210).*\.sql$/.test(file)).sort();
    for (const file of domain) await sql.exec(await readFile(new URL(file, migrationDirectory), "utf8"));
  }
  for (const [index, id] of ids.entries()) {
    await sql.query("insert into auth.users (id, raw_user_meta_data) values ($1, jsonb_build_object('display_name', $2::text))", [id, `Roommate ${index + 1}`]);
  }
  return sql;
}

function asUser(sql, identity, statement, values = []) {
  return sql.transaction(async (tx) => {
    await tx.exec(identity ? "set local role authenticated" : "set local role anon");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [identity ?? ""]);
    return (await tx.query(statement, values)).rows;
  });
}

async function create(sql, owner, name = "Maple House") {
  const [result] = await asUser(sql, owner, "select public.create_household($1, $2) as id", [name, "Asia/Kolkata"]);
  return result.id;
}

async function invite(sql, owner, id) {
  const [result] = await asUser(sql, owner, "select public.create_invitation($1) as code", [id]);
  return result.code;
}

const join = (sql, user, code) => asUser(sql, user, "select public.join_household($1) as id", [code]);

async function domainHousehold(t, members = [newcomer, memberFour, memberFive]) {
  const sql = await database(t, true);
  const home = await create(sql, admin);
  for (const member of members) await join(sql, member, await invite(sql, admin, home));
  return { sql, home };
}

async function assignedChore(sql, home, assignee) {
  const [task] = await asUser(sql, admin, `
    select public.create_chore($1, 'Kitchen cleanup', '', 'Cleaning', 'normal', 3, false, '20:00', current_date + 1) as id
  `, [home]);
  await asUser(sql, admin, "select public.assign_chore($1, $2, $3)", [home, task.id, assignee]);
  return task.id;
}

test("household features hide saved records and writes until an administrator restores them", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const otherHome = await create(sql, outsider, "Other flat");
  const choose = (actor, flags, target = home) => asUser(sql, actor,
    "select public.set_household_features($1, $2::text[])", [target, flags]);
  await assert.rejects(() => choose(newcomer, ["board"]), /Only an active administrator/);
  await assert.rejects(() => choose(admin, ["board"], otherHome), /Only an active administrator/);
  await assert.rejects(() => choose(admin, ["chores"]), /Choose valid household features/);

  const post = (actor, flat) => asUser(sql, actor,
    "select public.post_notice($1, 'note', 'Bins on Friday', null, false) as id", [flat]);
  const [{ id: notice }] = await post(admin, home);
  const [{ id: otherNotice }] = await post(outsider, otherHome);
  const saveExpense = (id) => asUser(sql, admin, `select public.save_household_expense($1, $2, null, 'Shared rent',
    'Rent', 10000, $3, current_date, 'equal', $4::jsonb, null)`, [home, id, admin,
    JSON.stringify([admin, newcomer].map((member_id) => ({ member_id, basis: 1 })))]);
  const expense = randomUUID();
  await saveExpense(expense);
  const saveAvailability = () => asUser(sql, newcomer,
    "select public.save_availability($1, 'busy', null, null, 'Personal reason')", [home]);
  await saveAvailability();
  const item = () => asUser(sql, admin,
    "select public.save_grocery_item($1, null, 'Milk', 'Dairy', 1, 'litre', false, '', 5000)", [home]);
  await item();
  const chore = await assignedChore(sql, home, admin);
  await choose(admin, ["groceries", "expenses", "board", "contributions", "availability"]);

  assert.deepEqual(await asUser(sql, newcomer, "select id from public.notices"), []);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.notices"), [{ id: otherNotice }]);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.expenses"), []);
  assert.deepEqual(await asUser(sql, newcomer, "select * from public.household_balances($1)", [home]), []);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.member_availability"), []);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.grocery_items"), []);
  assert.deepEqual(await asUser(sql, newcomer, "select public.household_report($1, 'week') as report", [home]), [{ report: null }]);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.tasks where id = $1", [chore]), [{ id: chore }]);
  assert.deepEqual(await asUser(sql, newcomer,
    "select event_type from public.chore_notifications where event_type in ('expense_added','notice_posted')"), []);
  await asUser(sql, newcomer, "select public.read_chore_notifications($1)", [home]);
  for (const write of [() => post(admin, home), () => saveExpense(randomUUID()), saveAvailability, item]) {
    await assert.rejects(write, /This household feature is turned off/);
  }

  await choose(admin, []);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.notices"), [{ id: notice }]);
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.expenses"), [{ id: expense }]);
  assert.deepEqual(await asUser(sql, newcomer, "select state from public.member_availability"), [{ state: "busy" }]);
  assert.deepEqual(await asUser(sql, newcomer,
    "select distinct read_at from public.chore_notifications where event_type in ('expense_added','notice_posted')"), [{ read_at: null }]);
});

test("flatmates can record a shopping trip and receive chore summaries with expenses turned off", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  await asUser(sql, admin, "select public.save_recurring_bill($1, null, 'Rent', 'Rent', 3000000, $2, 15, '{}'::uuid[], true)", [home, admin]);
  await sql.exec("update public.recurring_bills set last_expense_period = null, last_notice_period = null");
  await asUser(sql, admin, "select public.set_household_features($1, array['expenses'])", [home]);
  await asUser(sql, admin, "select public.save_grocery_item($1, null, 'Milk', 'Dairy', 1, 'litre', false, '', null)", [home]);
  const [{ id: item }] = await asUser(sql, admin, "select id from public.grocery_items");
  await asUser(sql, admin, "select public.request_grocery_chore($1, current_date + 1, '20:00')", [home]);
  const [{ task_id: task }] = await asUser(sql, admin, "select task_id from public.current_grocery_work($1)", [home]);
  await asUser(sql, newcomer, "select public.claim_grocery_chore($1, $2)", [home, task]);
  const trip = randomUUID();
  const lines = JSON.stringify([{ item_id: item, actual_quantity: 1 }]);
  const record = () => asUser(sql, newcomer,
    "select public.record_shopping_trip($1, $2, $3, current_date, $4::jsonb, null, null, null)", [home, trip, task, lines]);
  await record();
  await record();
  assert.deepEqual(await asUser(sql, admin, "select id, expense_id, total_paise::int from public.shopping_trips"),
    [{ id: trip, expense_id: null, total_paise: 0 }]);
  assert.deepEqual(await asUser(sql, admin, "select status from public.tasks where id = $1", [task]), [{ status: "submitted" }]);
  assert.deepEqual((await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'grocery_purchased' and record_id = $1", [trip])).rows,
    [{ recipient_id: admin, message: "Roommate 3 finished the shopping: 1 item." }]);
  await sql.query("select private.run_recurring_bills('2026-12-20T06:00:00Z')");
  assert.deepEqual((await sql.query("select id from public.expenses")).rows, []);
  assert.deepEqual((await sql.query("select private.send_weekly_summaries('2026-12-20T06:00:00Z') as sent")).rows, [{ sent: 2 }]);
  const [{ message }] = await asUser(sql, admin, "select message from public.chore_notifications where event_type = 'weekly_chore_summary'");
  assert.match(message, /^0 chores done this week/);
});

test("an emailed invitation requires the intended verified address", async (t) => {
  const { sql, home } = await domainHousehold(t, [memberFour]);
  const email = "roommate@example.test";
  const createEmailInvite = (actor) => asUser(sql, actor,
    "select public.create_email_invitation($1, $2) as invitation", [home, `  ${email.toUpperCase()}  `]);

  await assert.rejects(() => createEmailInvite(memberFour), /Only an active administrator/);
  const [{ invitation }] = await createEmailInvite(admin);
  assert.equal(invitation.household_name, "Maple House");
  await sql.query("update auth.users set email = 'other@example.test', email_confirmed_at = now() where id = $1", [outsider]);
  await assert.rejects(() => join(sql, outsider, invitation.code), /verified email address/);
  await sql.query("update auth.users set email = $2 where id = $1", [newcomer, email]);
  await assert.rejects(() => join(sql, newcomer, invitation.code), /verified email address/);
  await sql.query("update auth.users set email_confirmed_at = now() where id = $1", [newcomer]);
  assert.deepEqual(await join(sql, newcomer, invitation.code), [{ id: home }]);
});

test("replacement offers preserve the old assignment and allow a single claimant", async (t) => {
  const { sql, home } = await domainHousehold(t);
  const task = await assignedChore(sql, home, newcomer);
  await asUser(sql, newcomer, "select public.save_availability($1, 'leave', null, null, 'Private leave reason')", [home]);
  const [offer] = await asUser(sql, admin, "select id, previous_assignee from public.chore_replacements where task_id = $1 and status = 'open'", [task]);
  assert.equal(offer.previous_assignee, newcomer);
  assert.deepEqual(await asUser(sql, admin, "select reason from public.member_availability"), []);
  await assert.rejects(() => asUser(sql, newcomer, "select public.claim_chore_replacement($1, $2)", [home, offer.id]), /not eligible/);
  await asUser(sql, memberFour, "select public.claim_chore_replacement($1, $2)", [home, offer.id]);
  await assert.rejects(() => asUser(sql, memberFive, "select public.claim_chore_replacement($1, $2)", [home, offer.id]), /closed/);
  assert.deepEqual(await asUser(sql, admin, "select assignee_id from public.chore_assignments where task_id = $1 order by id", [task]),
    [{ assignee_id: newcomer }, { assignee_id: memberFour }]);
});

test("expired offers pick the lowest workload and escalate when everyone is unavailable", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  await assignedChore(sql, home, admin);
  const fallback = await assignedChore(sql, home, newcomer);
  await asUser(sql, newcomer, "select public.save_availability($1, 'busy', null, null, null)", [home]);
  await sql.query("update public.chore_replacements set expires_at = now() - interval '1 second' where task_id = $1", [fallback]);
  await sql.exec("select private.process_chore_queue()");
  assert.deepEqual(await asUser(sql, admin, "select assigned_to from public.tasks where id = $1", [fallback]), [{ assigned_to: memberFour }]);
  for (const member of [admin, memberFour]) {
    await asUser(sql, member, "select public.save_availability($1, 'busy', null, null, null)", [home]);
  }
  await sql.exec("update public.chore_replacements set expires_at = now() - interval '1 second' where status = 'open'");
  await sql.exec("select private.process_chore_queue()");
  assert.deepEqual(await asUser(sql, admin, "select status from public.tasks where id = $1", [fallback]), [{ status: "escalated" }]);
  assert.ok((await asUser(sql, admin, "select id from public.chore_notifications where event_type = 'replacement_escalated'")).length);
});

test("swaps and majority reviews preserve rework rounds and award points once to the completing roommate", async (t) => {
  const { sql, home } = await domainHousehold(t);
  const task = await assignedChore(sql, home, newcomer);
  await asUser(sql, newcomer, "select public.request_chore_swap($1, $2, $3)", [home, task, memberFour]);
  const [swap] = await asUser(sql, memberFour, "select id from public.chore_swaps where task_id = $1", [task]);
  await asUser(sql, memberFour, "select public.resolve_chore_swap($1, $2, true)", [home, swap.id]);
  const submit = () => asUser(sql, memberFour, "select public.submit_chore($1, $2, 'Done', null)", [home, task]);
  const lookup = () => asUser(sql, admin, "select id, state, round from public.chore_submissions where task_id = $1 order by round", [task]);
  const vote = (user, id, decision, reason = null) => asUser(sql, user, "select public.vote_on_chore($1, $2, $3, $4) as outcome", [home, id, decision, reason]);
  await submit();
  const [first] = await lookup();
  await assert.rejects(() => vote(memberFour, first.id, "approve"), /own submission/);
  assert.deepEqual(await vote(admin, first.id, "reject", "Wipe the counter"), [{ outcome: "pending" }]);
  await assert.rejects(() => vote(admin, first.id, "reject", "Second vote"), /already reviewed/);
  assert.deepEqual(await vote(newcomer, first.id, "reject", "Wipe the floor"), [{ outcome: "rejected" }]);
  assert.deepEqual(await asUser(sql, admin, "select task_id from public.contribution_awards"), []);
  await submit();
  const [, second] = await lookup();
  assert.deepEqual(await vote(admin, second.id, "approve"), [{ outcome: "pending" }]);
  assert.deepEqual(await vote(memberFive, second.id, "approve"), [{ outcome: "approved" }]);
  await assert.rejects(() => vote(newcomer, second.id, "approve"), /closed/);
  assert.deepEqual(await asUser(sql, admin, "select member_id, points from public.contribution_awards where task_id = $1", [task]),
    [{ member_id: memberFour, points: 3 }]);
  assert.equal((await asUser(sql, admin, "select reason from public.chore_votes where submission_id = $1", [first.id])).length, 2);
});

test("shopping purchases link an exact split, partial payments recalculate balances, and spending awards no points", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  await asUser(sql, admin, "select public.save_grocery_item($1, null, 'Rice', 'Grains', 1, 'bag', false, '', 5000)", [home]);
  await asUser(sql, admin, "select public.request_grocery_chore($1, current_date + 1, '20:00')", [home]);
  const [item] = await asUser(sql, newcomer, "select id from public.grocery_items where household_id = $1", [home]);
  const [work] = await asUser(sql, newcomer, "select task_id from public.current_grocery_work($1)", [home]);
  await asUser(sql, newcomer, "select public.claim_grocery_chore($1, $2)", [home, work.task_id]);
  const trip = randomUUID();
  const lines = JSON.stringify([{ item_id: item.id, actual_quantity: 1, price_paise: 1001 }]);
  const shares = JSON.stringify([admin, newcomer, memberFour].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, newcomer, "select public.record_shopping_trip($1, $2, $3, current_date, $4::jsonb, 'equal', $5::jsonb, null)",
    [home, trip, work.task_id, lines, shares]);
  await asUser(sql, newcomer, "select public.record_shopping_trip($1, $2, $3, current_date, $4::jsonb, 'equal', $5::jsonb, null)",
    [home, trip, work.task_id, lines, shares]);
  assert.deepEqual(await asUser(sql, admin, "select count(*)::int as count, sum(share_paise)::int as total from public.expense_shares where expense_id = $1", [trip]),
    [{ count: 3, total: 1001 }]);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.shopping_trips"), []);
  assert.deepEqual((await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'grocery_purchased' and record_id = $1", [trip])).rows,
    [{ recipient_id: admin, message: "Roommate 3 finished the shopping: 1 item, ₹10.01." }]);
  assert.deepEqual(await asUser(sql, admin, "select task_id from public.contribution_awards"), []);
  const balance = async () => (await asUser(sql, admin, "select net_paise::int as balance from public.household_balances($1) where member_id = $2", [home, admin]))[0].balance;
  const before = await balance();
  const settle = (amount) => asUser(sql, admin, "select public.record_settlement($1, $2, $3, $4, $5, false)",
    [home, randomUUID(), admin, newcomer, amount]);
  await assert.rejects(() => settle(-before + 1), /exceeds/);
  await settle(100);
  assert.equal(await balance(), before + 100);
  const [submission] = await asUser(sql, admin, "select id from public.chore_submissions where task_id = $1", [work.task_id]);
  await asUser(sql, admin, "select public.vote_on_chore($1, $2, 'approve', null)", [home, submission.id]);
  await asUser(sql, memberFour, "select public.vote_on_chore($1, $2, 'approve', null)", [home, submission.id]);
  assert.deepEqual(await asUser(sql, admin, "select member_id, points from public.contribution_awards"),
    [{ member_id: newcomer, points: 4 }]);
});

test("all expense split methods reconcile to integer paise and an edit preserves the old allocation", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const members = [admin, newcomer, memberFour];
  const save = (id, method, entries, total, revision = null, actor = admin) => asUser(sql, actor, `
    select public.save_household_expense($1, $2, $3, 'Shared bill', 'Utilities', $4, $5,
      current_date, $6, $7::jsonb, null)
  `, [home, id, revision, total, admin, method, JSON.stringify(entries)]);
  const inputs = (weights) => weights.map((basis, index) => ({ member_id: members[index], basis }));
  const read = (id) => asUser(sql, admin,
    "select share_paise::int as amount from public.expense_shares where expense_id = $1 order by member_id", [id]);
  const cases = [
    { method: "equal", weights: [1, 1, 1], amounts: [4, 3, 3] },
    { method: "selected", weights: [1, 1], amounts: [5, 5] },
    { method: "consumption", weights: [1, 2, 3], amounts: [2, 3, 5] },
    { method: "custom", weights: [1, 2, 7], amounts: [1, 2, 7] },
    { method: "percentage", weights: [3000, 3000, 4000], amounts: [3, 3, 4] },
  ];
  for (const entry of cases) {
    const id = randomUUID();
    await save(id, entry.method, inputs(entry.weights), 10);
    assert.deepEqual((await read(id)).map(({ amount }) => amount), entry.amounts);
  }
  await assert.rejects(() => save(randomUUID(), "percentage", inputs([3000, 3000, 3999]), 10), /100%/);
  await assert.rejects(() => save(randomUUID(), "custom", inputs([1, 2, 6]), 10), /expense total/);
  const edited = randomUUID();
  await save(edited, "equal", inputs([1, 1, 1]), 10);
  await assert.rejects(() => save(edited, "custom", inputs([2, 5, 13]), 20, 1, newcomer), /Only the creator/);
  await save(edited, "custom", inputs([2, 5, 13]), 20, 1);
  await assert.rejects(() => save(edited, "equal", inputs([1, 1, 1]), 10, 1), /Reload it/);
  const [previous] = await asUser(sql, admin,
    "select (snapshot->>'total_paise')::int as total, jsonb_array_length(snapshot->'shares') as entries from public.expense_revisions where expense_id = $1",
    [edited]);
  assert.deepEqual(previous, { total: 10, entries: 3 });
  assert.deepEqual((await read(edited)).map(({ amount }) => amount), [2, 5, 13]);
});

test("creating a household gives its creator admin access and isolates household data", async (t) => {
  const sql = await database(t);
  const id = await create(sql, admin);
  const otherId = await create(sql, outsider, "River House");
  assert.deepEqual(await asUser(sql, admin, "select id, name from public.households"), [{ id, name: "Maple House" }]);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.households"), [{ id: otherId }]);
  assert.deepEqual(await asUser(sql, outsider, "select user_id from public.household_members where household_id = $1", [id]), []);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.profiles where id = $1", [admin]), []);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.household_activity where household_id = $1", [id]), []);
  assert.deepEqual(await asUser(sql, admin, "select role from public.household_members"), [{ role: "admin" }]);
  await assert.rejects(() => create(sql, admin), /already belong/);
  await assert.rejects(() => asUser(sql, null, "select * from public.households"), /permission denied/);
  await assert.rejects(() => asUser(sql, null, "select public.create_household('House', 'UTC')"), /permission denied/);
  await assert.rejects(() => asUser(sql, outsider, "update public.households set name = 'Changed' where id = $1", [id]), /permission denied/);
  await asUser(sql, admin, "update public.profiles set display_name = 'New name' where id = $1", [admin]);
  assert.deepEqual(await asUser(sql, admin, "select display_name from public.profiles"), [{ display_name: "New name" }]);
});

test("invitations expire, are single-use, and cannot admit a seventh member", async (t) => {
  const sql = await database(t);
  const id = await create(sql, admin);
  const expired = await invite(sql, admin, id);
  await sql.query("update public.household_invitations set expires_at = now() - interval '1 hour' where token_hash = sha256(convert_to($1, 'UTF8'))", [expired]);
  await assert.rejects(() => join(sql, newcomer, expired), /invalid or expired/);
  const codes = await Promise.all(Array.from({ length: 6 }, () => invite(sql, admin, id)));
  assert.match(codes[0], /^[a-f0-9]{32}$/);
  assert.deepEqual(await join(sql, newcomer, codes[0]), [{ id }]);
  assert.deepEqual(await join(sql, newcomer, codes[0]), [{ id }]);
  await assert.rejects(() => join(sql, outsider, codes[0]), /invalid or expired/);
  await assert.rejects(() => invite(sql, newcomer, id), /Only an active administrator/);
  await assert.rejects(() => asUser(sql, newcomer, "select * from public.household_invitations"), /permission denied/);
  for (const [index, member] of [outsider, memberFour, memberFive, memberSix].entries()) {
    await join(sql, member, codes[index + 1]);
  }
  await assert.rejects(() => join(sql, memberSeven, codes[5]), /six active members/);
  assert.deepEqual(await asUser(sql, admin, "select count(*)::int as members from public.household_members"), [{ members: 6 }]);
});

test("administrators can manage the roster while retaining the last admin and historical rows", async (t) => {
  const sql = await database(t);
  const id = await create(sql, admin);
  await join(sql, secondAdmin, await invite(sql, admin, id));
  const manage = (actor, target, operation) => asUser(sql, actor, "select public.manage_household_member($1, $2, $3)", [id, target, operation]);
  await assert.rejects(() => manage(admin, admin, "demote"), /at least one active administrator/);
  await assert.rejects(() => manage(secondAdmin, admin, "deactivate"), /Only an active administrator/);
  await manage(admin, secondAdmin, "promote");
  await manage(secondAdmin, admin, "deactivate");
  assert.deepEqual(await asUser(sql, admin, "select id from public.households"), []);
  assert.deepEqual(await asUser(sql, secondAdmin, "select active from public.household_members where user_id = $1", [admin]), [{ active: false }]);
  await join(sql, admin, await invite(sql, secondAdmin, id));
  assert.deepEqual(await asUser(sql, admin, "select role, active from public.household_members where user_id = $1", [admin]), [{ role: "member", active: true }]);
  const setup = (actor, timezone) => asUser(sql, actor,
    "select public.update_household_settings($1, 'Updated Home', $2, 'single', 45)", [id, timezone]);
  await assert.rejects(() => setup(admin, "UTC"), /Only an active administrator/);
  await assert.rejects(() => setup(secondAdmin, "Invalid/Zone"), /valid time zone/);
  await setup(secondAdmin, "UTC");
  assert.deepEqual(await asUser(sql, admin, "select name, time_zone, verification_mode, replacement_minutes from public.households"),
    [{ name: "Updated Home", time_zone: "UTC", verification_mode: "single", replacement_minutes: 45 }]);
});

test("recurrence follows household dates, keeps stable snapshots, and can be safely retried", async (t) => {
  const sql = await database(t);
  const id = await create(sql, admin);
  const outsideId = await create(sql, outsider);
  const template = async (actor, householdId, { target = null, name, frequency, weekday = null, points = 3, active = true }) => {
    const [row] = await asUser(sql, actor, `
      select public.save_task_template($1, $2, $3, '', 'Cleaning', 'normal', $4, false, $5,
        $6::smallint, '08:30'::time, '2026-12-06'::date, $7) as id
    `, [householdId, target, name, points, frequency, weekday, active]);
    return row.id;
  };
  const generate = async (time) => {
    const { rows: [row] } = await sql.query("select private.generate_recurring_tasks($1) as generated", [time]);
    return row.generated;
  };
  const daily = await template(admin, id, { name: "Wash dishes", frequency: "daily" });
  await template(admin, id, { name: "Clean bathroom", frequency: "weekly", weekday: 1 });
  await assert.rejects(() => template(outsider, outsideId, { target: daily, name: "Unwanted edit", frequency: "daily" }), /not found/);
  assert.equal(await generate("2026-12-06T18:29:00Z"), 1);
  assert.equal(await generate("2026-12-06T18:30:00Z"), 2);
  assert.equal(await generate("2026-12-06T18:31:00Z"), 0);
  await template(admin, id, { target: daily, name: "Wash vessels", frequency: "daily", points: 4 });
  assert.equal(await generate("2026-12-07T18:30:00Z"), 1);
  const tasks = await asUser(sql, admin, `
    select name, scheduled_on::text as day, effort_points::int as points, due_at
    from public.tasks order by scheduled_on, name
  `);
  assert.deepEqual(tasks.map(({ name, day, points }) => ({ name, day, points })), [
    { name: "Wash dishes", day: "2026-12-06", points: 3 },
    { name: "Clean bathroom", day: "2026-12-07", points: 3 },
    { name: "Wash dishes", day: "2026-12-07", points: 3 },
    { name: "Wash vessels", day: "2026-12-08", points: 4 },
  ]);
  assert.equal(tasks[0].due_at.toISOString(), "2026-12-06T03:00:00.000Z");
  await template(admin, id, { target: daily, name: "Wash vessels", frequency: "daily", active: false });
  assert.equal(await generate("2026-12-08T18:30:00Z"), 0);
  assert.deepEqual(await asUser(sql, outsider, "select id from public.tasks"), []);
  await assert.rejects(() => asUser(sql, admin, "select private.generate_recurring_tasks()"), /permission denied/);
});

test("a daily recurring chore goes to a different roommate each day, even when one roommate is always free", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  // Two roommates carry other open chores, so the admin always has the lightest workload.
  await assignedChore(sql, home, newcomer);
  await assignedChore(sql, home, memberFour);
  const [{ id: template }] = await asUser(sql, admin, `
    select public.save_task_template($1, null, 'Wash dishes', '', 'Kitchen', 'normal', 2, false, 'daily',
      null::smallint, '20:00'::time, current_date - 1, true) as id
  `, [home]);
  const week = [];
  for (let day = 0; day < 6; day += 1) {
    await sql.query("select private.generate_recurring_tasks(now() + make_interval(days => $1))", [day]);
    await sql.exec("select private.process_chore_queue()");
    const [{ id, assigned_to: owner }] = await sql.query(
      "select id, assigned_to from public.tasks where template_id = $1 and assigned_to is not null and status = 'assigned' order by scheduled_on limit 1", [template],
    ).then((result) => result.rows);
    week.push(owner);
    // The roommate finishes the chore, so their workload drops back to zero.
    await sql.query("update public.tasks set status = 'approved', completed_at = now() where id = $1", [id]);
  }
  assert.equal(week.length, 6);
  assert.equal(new Set(week.slice(0, 3)).size, 3, "the first three days go to three different roommates");
  assert.deepEqual(week.slice(3), week.slice(0, 3), "the rotation then repeats in the same order");
});

test("an administrator fixes the order of a recurring chore and the calendar follows it", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const saveTemplate = async (name) => (await asUser(sql, admin, `
    select public.save_task_template($1, null, $2, '', 'Kitchen', 'normal', 2, false, 'daily',
      null::smallint, '20:00'::time, current_date - 1, true) as id
  `, [home, name]))[0].id;
  const setOrder = (actor, template, members) => asUser(sql, actor, "select public.set_template_rotation($1, $2, $3::uuid[])", [home, template, members]);
  const generateDays = async (count) => {
    for (let day = 0; day < count; day += 1) {
      await sql.query("select private.generate_recurring_tasks(now() + make_interval(days => $1))", [day]);
      await sql.exec("select private.process_chore_queue()");
    }
  };
  const turns = async (template) => (await sql.query(`
    select task.assigned_to, (task.scheduled_on - template.starts_on) as turn
    from public.tasks task join public.task_templates template on template.id = task.template_id
    where task.template_id = $1 order by task.scheduled_on
  `, [template])).rows;

  const dishes = await saveTemplate("Wash dishes");
  const order = [memberFour, admin, newcomer];
  await assert.rejects(() => setOrder(newcomer, dishes, order), /administrator/);
  await assert.rejects(() => setOrder(admin, dishes, [admin, admin]), /at most once/);
  await assert.rejects(() => setOrder(admin, dishes, [outsider]), /at most once/);
  await setOrder(admin, dishes, order);
  assert.deepEqual((await asUser(sql, newcomer, `select member_id from public.task_template_rotation where template_id = $1 order by position`, [dishes])).map((row) => row.member_id), order);

  await generateDays(6);
  const dishDays = await turns(dishes);
  assert.equal(dishDays.length, 6);
  for (const { assigned_to: owner, turn } of dishDays) assert.equal(owner, order[turn % 3], `day ${turn} follows the fixed order`);

  // A busy roommate is skipped for their turns; the next roommate in the order covers.
  await asUser(sql, newcomer, "select public.save_availability($1, 'busy', null, null, null)", [home]);
  const trash = await saveTemplate("Take out trash");
  await setOrder(admin, trash, [newcomer, memberFour]);
  await generateDays(3);
  const trashDays = await turns(trash);
  assert.ok(trashDays.length >= 3);
  assert.ok(trashDays.every(({ assigned_to: owner }) => owner === memberFour), "the busy roommate's turns go to the next in the order");

  // Clearing the order returns to automatic sharing.
  await setOrder(admin, trash, []);
  assert.deepEqual(await asUser(sql, admin, "select member_id from public.task_template_rotation where template_id = $1", [trash]), []);
});

test("device subscriptions follow the signed-in user and new notifications wake the delivery route", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const device = "https://push.example.test/device-one-long-enough";
  const save = (user, endpoint = device) => asUser(sql, user, "select public.save_push_subscription($1, $2, $3, 'Test browser')", [endpoint, "p".repeat(40), "a".repeat(20)]);
  const owned = (user) => asUser(sql, user, "select endpoint from public.push_subscriptions");

  await save(admin);
  assert.equal((await owned(admin)).length, 1);
  assert.deepEqual(await owned(newcomer), []);
  await save(newcomer); // the same browser, now signed in as someone else
  assert.deepEqual(await owned(admin), []);
  assert.equal((await owned(newcomer)).length, 1);
  await asUser(sql, admin, "select public.remove_push_subscription($1)", [device]);
  assert.equal((await owned(newcomer)).length, 1, "another user cannot remove this device");
  await asUser(sql, newcomer, "select public.remove_push_subscription($1)", [device]);
  assert.deepEqual(await owned(newcomer), []);
  await assert.rejects(() => asUser(sql, null, "select public.save_push_subscription($1, $2, $3, null)", [device, "p".repeat(40), "a".repeat(20)]), /permission denied/);
  await assert.rejects(() => save(admin, "http://insecure.example.test/not-allowed-device"), /check/);

  const calls = async () => (await sql.query("select url, headers from net.calls")).rows;
  await sql.exec("delete from net.calls");
  await assignedChore(sql, home, newcomer);
  assert.deepEqual(await calls(), [], "nothing is sent until the delivery route is configured");
  await sql.exec("insert into private.push_settings (url, secret) values ('https://app.example.test/api/push/dispatch', 'shared-secret-value')");
  await assignedChore(sql, home, newcomer);
  assert.equal((await calls()).length, 1);
  assert.equal((await calls())[0].url, "https://app.example.test/api/push/dispatch");
  assert.equal((await calls())[0].headers.Authorization, "Bearer shared-secret-value");

  await sql.exec("delete from net.calls");
  await sql.query("select private.notify_roommates($1, 'grocery_added')", [home]);
  assert.equal((await calls()).length, 1, "one request covers every roommate notified by the same update");

  await sql.exec("delete from net.calls");
  await sql.exec("update public.chore_notifications set pushed_at = now()");
  await sql.exec("select private.ping_push_dispatcher(true)");
  assert.equal((await calls()).length, 0, "nothing to retry once everything was handed over");
  await sql.exec("update public.chore_notifications set created_at = now() - interval '2 minutes', pushed_at = null where id = (select id from public.chore_notifications limit 1)");
  await sql.exec("select private.ping_push_dispatcher(true)");
  assert.equal((await calls()).length, 1, "an overdue notification is retried");
});

test("an unanswered payment request reminds the roommate who must act, once", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const payment = randomUUID();
  await asUser(sql, admin, "select public.save_household_expense($1, $2, null, 'Rent', 'Rent', 2000, $3, current_date, 'equal', $4::jsonb, null)",
    [home, randomUUID(), newcomer, JSON.stringify([admin, newcomer].map((member_id) => ({ member_id, basis: 1 })))]);
  await asUser(sql, admin, "select public.record_settlement($1, $2, $3, $4, 500, true)", [home, payment, admin, newcomer]);
  const reminders = async () => (await sql.query("select recipient_id from public.chore_notifications where event_type = 'settlement_reminder'")).rows;
  await sql.exec("select private.send_payment_reminders()");
  assert.deepEqual(await reminders(), [], "too soon to nag");
  await sql.exec("update public.settlements set created_at = now() - interval '2 days'");
  await sql.exec("select private.send_payment_reminders()");
  await sql.exec("select private.send_payment_reminders()");
  assert.deepEqual(await reminders(), [{ recipient_id: newcomer }], "sent once, to the roommate who did not make the request");
});

test("members can record one-off chores and only household admins can cancel them", async (t) => {
  const sql = await database(t);
  const id = await create(sql, admin);
  await join(sql, newcomer, await invite(sql, admin, id));
  const [task] = await asUser(sql, newcomer, `
    select public.create_chore($1, 'Buy essentials', 'Get bin bags', 'Groceries', 'high', 4, true,
      '20:30'::time, '2026-12-08'::date) as id
  `, [id]);
  const cancel = (actor) => asUser(sql, actor, "select public.cancel_chore($1, $2)", [id, task.id]);
  await assert.rejects(() => cancel(newcomer), /Only an active administrator/);
  await assert.rejects(() => cancel(outsider), /Only an active administrator/);
  await cancel(admin);
  const [saved] = await asUser(sql, newcomer, "select status, recurrence, evidence_required, due_at from public.tasks where id = $1", [task.id]);
  assert.equal(saved.status, "cancelled");
  assert.equal(saved.recurrence, "ad_hoc");
  assert.equal(saved.evidence_required, true);
  assert.equal(saved.due_at.toISOString(), "2026-12-08T15:00:00.000Z");
  const audit = await asUser(sql, newcomer, "select event_type from public.household_activity where record_id = $1 order by created_at", [task.id]);
  assert.deepEqual(audit.map(({ event_type }) => event_type), ["task_created", "task_cancelled"]);
});

test("a cook lists groceries for the buyer on duty, who ticks them off and adds them to expenses", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const [{ id: template }] = await asUser(sql, admin, `
    select public.save_task_template($1, null, 'Buy groceries', '', 'Groceries', 'normal', 2, false, 'daily',
      null::smallint, '20:00'::time, current_date, true) as id
  `, [home]);
  await asUser(sql, admin, "select public.set_template_rotation($1, $2, $3::uuid[])", [home, template, [newcomer]]);
  await sql.exec("select private.generate_recurring_tasks()");
  await sql.exec("select private.process_chore_queue()");
  const [duty] = (await sql.query("select id, assigned_to from public.tasks where template_id = $1", [template])).rows;
  assert.equal(duty.assigned_to, newcomer, "the fixed buyer takes the daily shopping duty");
  assert.equal((await sql.query("select 1 from public.grocery_chores where task_id = $1", [duty.id])).rows.length, 1);

  const [{ id: meal }] = await asUser(sql, admin, "select public.create_chore($1, 'Cook dinner', '', 'Cooking', 'normal', 3, false, '20:00', current_date + 1) as id", [home]);
  await asUser(sql, admin, "select public.assign_chore($1, $2, $3)", [home, meal, memberFour]);
  const wanted = JSON.stringify([{ name: "Onions", quantity: 2, unit: "kg" }, { name: "Paneer", quantity: 1, unit: "packet", urgent: true }]);
  await assert.rejects(() => asUser(sql, newcomer, "select public.request_chore_groceries($1, $2, $3::jsonb)", [home, meal, wanted]), /Only the cook/);
  await sql.exec("delete from public.chore_notifications");
  const [{ added }] = await asUser(sql, memberFour, "select public.request_chore_groceries($1, $2, $3::jsonb) as added", [home, meal, wanted]);
  assert.equal(added, 2);
  assert.deepEqual((await sql.query("select recipient_id, event_type from public.chore_notifications where event_type = 'grocery_list_shared'")).rows,
    [{ recipient_id: newcomer, event_type: "grocery_list_shared" }], "only the buyer on duty is told");
  const [{ again }] = await asUser(sql, memberFour, "select public.request_chore_groceries($1, $2, $3::jsonb) as again", [home, meal, wanted]);
  assert.equal(again, 0, "repeating the same list adds nothing");

  const items = await asUser(sql, newcomer, "select id, name from public.grocery_items where household_id = $1 order by name", [home]);
  const pick = (user, item, price) => asUser(sql, user, "select public.set_grocery_pick($1, $2, true, 2, $3)", [home, item, price]);
  await assert.rejects(() => pick(memberFour, items[0].id, 4000), /Only the assigned shopper/);
  await pick(newcomer, items[0].id, 4000);
  await pick(newcomer, items[1].id, 6000);
  await asUser(sql, newcomer, "select public.set_grocery_pick($1, $2, false, null, null)", [home, items[1].id]);
  const ticked = await asUser(sql, newcomer, "select name, picked_price_paise::int as price from public.grocery_items where picked_at is not null");
  assert.deepEqual(ticked, [{ name: "Onions", price: 4000 }]);

  const trip = randomUUID();
  const lines = JSON.stringify([{ item_id: items[0].id, actual_quantity: 2, price_paise: 4000 }]);
  const shares = JSON.stringify([admin, newcomer, memberFour].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, newcomer, "select public.record_shopping_trip($1, $2, $3, current_date, $4::jsonb, 'equal', $5::jsonb, null)", [home, trip, duty.id, lines, shares]);
  assert.deepEqual(await asUser(sql, admin, "select total_paise::int as total, payer_id from public.expenses where id = $1", [trip]), [{ total: 4000, payer_id: newcomer }]);

  // With nothing left to buy, the next buyer is not stuck waiting for a trip to record.
  await sql.exec("update public.grocery_items set state = 'removed' where state = 'pending'");
  const next = await assignedChore(sql, home, newcomer);
  await sql.query("insert into public.grocery_chores (household_id, task_id) values ($1, $2)", [home, next]);
  await assert.doesNotReject(() => sql.query("update public.tasks set status = 'submitted' where id = $1", [next]));
  const blocked = await assignedChore(sql, home, newcomer);
  await sql.query("insert into public.grocery_chores (household_id, task_id) values ($1, $2)", [home, blocked]);
  await asUser(sql, admin, "select public.save_grocery_item($1, null, 'Rice', 'Grains', 1, 'bag', false, '', null)", [home]);
  await assert.rejects(() => sql.query("update public.tasks set status = 'submitted' where id = $1", [blocked]), /Record the shopping trip/);
});

test("administrators delete mistaken chores, and their housekeeping stays out of roommates' activity", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const chore = await assignedChore(sql, home, newcomer);
  const count = (table) => sql.query(`select count(*)::int as n from public.${table} where task_id = $1`, [chore]).then((r) => r.rows[0].n);
  assert.ok(await count("chore_assignments") > 0 && await count("chore_notifications") > 0);

  await assert.rejects(() => asUser(sql, newcomer, "select public.delete_chore($1, $2)", [home, chore]), /Only an active administrator/);
  await asUser(sql, admin, "select public.delete_chore($1, $2)", [home, chore]);
  assert.equal((await sql.query("select 1 from public.tasks where id = $1", [chore])).rows.length, 0);
  assert.equal(await count("chore_assignments"), 0);
  assert.equal(await count("chore_notifications"), 0);
  await assert.rejects(() => asUser(sql, admin, "select public.delete_chore($1, $2)", [home, chore]), /no longer exists/);

  const done = await assignedChore(sql, home, newcomer);
  await sql.query("update public.tasks set status = 'approved', completed_at = now() where id = $1", [done]);
  await assert.rejects(() => asUser(sql, admin, "select public.delete_chore($1, $2)", [home, done]), /completed work/);

  const [{ id: template }] = await asUser(sql, admin, `
    select public.save_task_template($1, null, 'Wash dishes', '', 'Kitchen', 'normal', 2, false, 'daily',
      null::smallint, '20:00'::time, current_date, true) as id`, [home]);
  await sql.exec("select private.generate_recurring_tasks()");
  const [instance] = (await sql.query("select id from public.tasks where template_id = $1", [template])).rows;
  await assert.rejects(() => asUser(sql, admin, "select public.delete_chore($1, $2)", [home, instance.id]), /recurring/);
  await asUser(sql, admin, "select public.delete_task_template($1, $2)", [home, template]);
  await sql.exec("select private.generate_recurring_tasks()");
  assert.equal((await sql.query("select 1 from public.tasks where template_id = $1", [template])).rows.length, 0, "nothing is recreated");

  await asUser(sql, admin, `select public.save_task_template($1, null, 'Sweep', '', 'Cleaning', 'normal', 2, false, 'weekly',
    1::smallint, '20:00'::time, current_date, true)`, [home]);
  assert.equal((await sql.query("select 1 from public.household_activity where record_id = $1 and event_type <> 'task_deleted'", [chore])).rows.length, 0, "old activity about a deleted chore is gone");

  const kinds = (user) => asUser(sql, user, "select distinct event_type from public.household_activity order by 1").then((rows) => rows.map((row) => row.event_type));
  const seenByRoommate = await kinds(newcomer);
  const seenByAdmin = await kinds(admin);
  for (const hidden of ["task_deleted", "template_created", "template_deleted", "invitation_created", "chore_assigned"]) {
    assert.ok(seenByAdmin.includes(hidden), `the administrator sees ${hidden}`);
    assert.ok(!seenByRoommate.includes(hidden), `a roommate does not see ${hidden}`);
  }
  assert.ok(seenByRoommate.includes("task_created") && seenByRoommate.includes("member_joined"), "everyday activity stays visible");
});

test("a roommate can record a payment or request one after a rent split", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour, memberFive]);
  const everyone = [admin, newcomer, memberFour, memberFive];
  const shares = JSON.stringify(everyone.map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, memberFive, "select public.save_household_expense($1, $2, null, 'Rent', 'Rent', 2550000, $3, current_date, 'equal', $4::jsonb, null)",
    [home, randomUUID(), memberFive, shares]);
  const paid = randomUUID();
  await asUser(sql, admin, "select public.record_settlement($1, $2, $3, $4, 637500, false)", [home, paid, admin, memberFive]);
  const asked = randomUUID();
  await asUser(sql, memberFive, "select public.record_settlement($1, $2, $3, $4, 637500, true)", [home, asked, newcomer, memberFive]);
  await asUser(sql, newcomer, "select public.resolve_settlement($1, $2, true)", [home, asked]);
  assert.deepEqual(await asUser(sql, admin, "select state from public.settlements order by created_at, id"), [{ state: "completed" }, { state: "completed" }]);
});

test("UPI ids are validated, and a reported payment only counts once the receiver confirms it", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  await asUser(sql, newcomer, "select public.save_upi_id($1)", ["roshan.k@okaxis"]);
  assert.deepEqual(await asUser(sql, admin, "select upi_id from public.profiles where id = $1", [newcomer]), [{ upi_id: "roshan.k@okaxis" }], "housemates can read it to pay");
  await assert.rejects(() => asUser(sql, newcomer, "select public.save_upi_id($1)", ["not a upi id"]), /check/);
  await asUser(sql, newcomer, "select public.save_upi_id($1)", ["  "]);
  assert.deepEqual(await asUser(sql, newcomer, "select upi_id from public.profiles where id = $1", [newcomer]), [{ upi_id: null }], "blank clears it");

  const shares = JSON.stringify([admin, newcomer, memberFour].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, newcomer, "select public.save_household_expense($1, $2, null, 'Rent', 'Rent', 3000000, $3, current_date, 'equal', $4::jsonb, null)",
    [home, randomUUID(), newcomer, shares]);
  const owes = async () => (await asUser(sql, admin, "select net_paise::int as net from public.household_balances($1) where member_id = $2", [home, admin]))[0].net;
  assert.equal(await owes(), -1000000);

  const first = randomUUID();
  await assert.rejects(() => asUser(sql, newcomer, "select public.report_payment($1, $2, $3, $4, 1000000)", [home, first, admin, newcomer]), /Only the person paying/);
  await asUser(sql, admin, "select public.report_payment($1, $2, $3, $4, 1000000)", [home, first, admin, newcomer]);
  await asUser(sql, admin, "select public.report_payment($1, $2, $3, $4, 1000000)", [home, first, admin, newcomer]); // a second tap is harmless
  assert.equal(await owes(), -1000000, "still owed until the receiver confirms");
  assert.deepEqual((await sql.query("select recipient_id, event_type from public.chore_notifications where event_type = 'payment_sent'")).rows,
    [{ recipient_id: newcomer, event_type: "payment_sent" }], "only the receiver is asked to confirm");
  await assert.rejects(() => asUser(sql, admin, "select public.report_payment($1, $2, $3, $4, 100)", [home, randomUUID(), admin, newcomer]), /already waiting/);
  await assert.rejects(() => asUser(sql, memberFour, "select public.confirm_payment($1, $2, true)", [home, first]), /Only the person receiving/);
  await asUser(sql, newcomer, "select public.confirm_payment($1, $2, true)", [home, first]);
  assert.equal(await owes(), 0, "confirmed, so the balance is settled");
  await assert.rejects(() => asUser(sql, newcomer, "select public.confirm_payment($1, $2, true)", [home, first]), /no longer waiting/);

  // A payment the receiver says never arrived is cancelled and the balance is untouched.
  const second = randomUUID();
  await asUser(sql, memberFour, "select public.report_payment($1, $2, $3, $4, 500000)", [home, second, memberFour, newcomer]);
  await sql.exec("update public.settlements set created_at = now() - interval '2 days' where state = 'sent'");
  await sql.exec("select private.send_payment_reminders()");
  assert.deepEqual((await sql.query("select recipient_id from public.chore_notifications where event_type = 'settlement_reminder'")).rows,
    [{ recipient_id: newcomer }], "an unconfirmed payment nudges the receiver");
  await asUser(sql, newcomer, "select public.confirm_payment($1, $2, false)", [home, second]);
  assert.deepEqual(await asUser(sql, admin, "select state from public.settlements where id = $1", [second]), [{ state: "cancelled" }]);
});

test("monthly bills become expenses on their due day, or ask the payer for the amount, with a heads-up first", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const everyone = [admin, newcomer, memberFour];
  const save = (user, amount, day = 15, members = everyone) => asUser(sql, user,
    "select public.save_recurring_bill($1, null, $2, 'Rent', $3, $4, $5, $6::uuid[], true) as id",
    [home, amount ? "Flat rent" : "Electricity", amount, newcomer, day, members]);
  await assert.rejects(() => save(newcomer, 3000000), /Only an active administrator/);
  await assert.rejects(() => save(admin, 3000000, 29), /between 1 and 28/);
  await assert.rejects(() => save(admin, 3000000, 15, [admin, outsider]), /Choose the roommates/);

  const [{ id: rent }] = await save(admin, 3000000);
  const [{ id: power }] = await save(admin, null);
  await sql.exec("update public.recurring_bills set last_expense_period = null, last_notice_period = null");
  const now = new Date();
  const at = (day, hour) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, hour)).toISOString();
  const run = (day, hour) => sql.query("select private.run_recurring_bills($1) as handled", [at(day, hour)]).then((r) => r.rows[0].handled);
  const notices = (event) => sql.query("select recipient_id from public.chore_notifications where event_type = $1 order by recipient_id", [event]).then((r) => r.rows.length);

  await sql.exec("delete from public.chore_notifications");
  assert.equal(await run(13, 3), 0, "nothing happens before 9am household time");
  await run(13, 6); // 11:30 in Kolkata, two days before the due day
  assert.equal(await notices("bill_upcoming"), 6, "both bills warn all three sharing roommates");
  await run(13, 7);
  assert.equal(await notices("bill_upcoming"), 6, "and only once");
  assert.deepEqual((await sql.query("select count(*)::int as n from public.expenses")).rows, [{ n: 0 }]);

  await run(15, 6);
  const expenses = (await sql.query("select description, total_paise::int as total, payer_id, created_by, split_method from public.expenses")).rows;
  assert.equal(expenses.length, 1);
  assert.match(expenses[0].description, /^Flat rent · /);
  assert.deepEqual([expenses[0].total, expenses[0].payer_id, expenses[0].split_method], [3000000, newcomer, "equal"]);
  assert.deepEqual((await sql.query("select member_id, share_paise::int as share from public.expense_shares order by share_paise, member_id")).rows.map((row) => row.share), [1000000, 1000000, 1000000]);
  assert.equal(await notices("expense_added"), 2, "the other two roommates hear about their share");
  assert.deepEqual((await sql.query("select recipient_id from public.chore_notifications where event_type = 'bill_due'")).rows, [{ recipient_id: newcomer }], "the payer is asked for the electricity amount");
  await run(15, 8);
  await run(16, 8);
  assert.equal((await sql.query("select count(*)::int as n from public.expenses")).rows[0].n, 1, "one expense per month");

  // A bill added after its due day waits for next month instead of creating a backdated expense.
  const late = await asUser(sql, admin, "select public.save_recurring_bill($1, null, 'Wifi', 'Internet', 80000, $2, 1, $3::uuid[], true) as id", [home, admin, everyone]);
  assert.ok((await sql.query("select last_expense_period from public.recurring_bills where id = $1", [late[0].id])).rows[0].last_expense_period, "this month is skipped");
  assert.ok(rent && power);
});

test("every Sunday morning each roommate gets one personal summary", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const shares = JSON.stringify([admin, newcomer, memberFour].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, newcomer, "select public.save_household_expense($1, $2, null, 'Rent', 'Rent', 3000000, $3, current_date, 'equal', $4::jsonb, null)",
    [home, randomUUID(), newcomer, shares]);

  // A recent Sunday early in the month, at 11:30 in the household's time zone, so every date below is predictable.
  const sunday = new Date(); sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay()); sunday.setUTCHours(6, 0, 0, 0);
  while (sunday.getUTCDate() > 24) sunday.setUTCDate(sunday.getUTCDate() - 7);
  const days = (count) => new Date(sunday.getTime() + count * 86_400_000).toISOString();
  const open = await assignedChore(sql, home, admin);
  const done = await assignedChore(sql, home, admin);
  await sql.query("update public.tasks set due_at = $2::timestamptz where id = $1", [open, days(2)]);
  await sql.query("update public.tasks set status = 'approved', completed_at = $2::timestamptz where id = $1", [done, days(-1)]);
  await asUser(sql, admin, "select public.save_recurring_bill($1, null, 'Wifi', 'Internet', 80000, $2, $4, $3::uuid[], true)",
    [home, admin, [admin, newcomer, memberFour], new Date(days(2)).getUTCDate()]);

  const run = (moment) => sql.query("select private.send_weekly_summaries($1) as sent", [moment]).then((r) => r.rows[0].sent);
  assert.equal(await run(new Date(sunday.getTime() - 5 * 3_600_000).toISOString()), 0, "not before 9am");
  assert.equal(await run(days(1)), 0, "not on other days");
  assert.equal(await run(sunday.toISOString()), 3);
  assert.equal(await run(sunday.toISOString()), 0, "once per Sunday");

  const message = (user) => sql.query("select message from public.chore_notifications where event_type = 'weekly_summary' and recipient_id = $1", [user]).then((r) => r.rows[0].message);
  assert.equal(await message(admin), "You owe ₹10,000. 1 chore done this week, 1 coming up. Due soon: Wifi.");
  assert.equal(await message(newcomer), "You are owed ₹20,000. 0 chores done this week, 0 coming up. Due soon: Wifi.");
  assert.match(await message(memberFour), /^You owe ₹10,000\./);
});

test("a bill shared by everyone also covers roommates who join afterwards", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const [{ id: bill }] = await asUser(sql, admin, "select public.save_recurring_bill($1, null, 'Rent', 'Rent', 3000000, $2, 15, '{}'::uuid[], true) as id", [home, admin]);
  await sql.exec("update public.recurring_bills set last_expense_period = null, last_notice_period = null");
  await join(sql, memberFour, await invite(sql, admin, home));
  const now = new Date();
  await sql.query("select private.run_recurring_bills($1)", [new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 6)).toISOString()]);
  const shares = await sql.query("select count(*)::int as people, min(share_paise)::int as each from public.expense_shares");
  assert.deepEqual(shares.rows, [{ people: 3, each: 1000000 }], "the late joiner pays a share too");
  assert.ok(bill);
});

test("the notice board: notes, polls with one changeable vote each, and who may manage them", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer]);
  const post = (user, kind, body, options = [], pin = false) =>
    asUser(sql, user, "select public.post_notice($1, $2, $3, $4::text[], $5) as id", [home, kind, body, options, pin]);

  await assert.rejects(post(newcomer, "note", "Pinned by me", [], true), /Only an administrator can pin/);
  await assert.rejects(post(admin, "poll", "Which wifi plan?", ["Only one"]), /two to six different options/);
  await assert.rejects(post(admin, "poll", "Which wifi plan?", ["Fast", "fast"]), /two to six different options/);
  await assert.rejects(post(outsider, "note", "Hello everyone"), /not a member/);

  const [{ id: note }] = await post(admin, "note", "Landlord visits on Friday at 5pm", [], true);
  const [{ id: poll }] = await post(newcomer, "poll", "Which wifi plan?", ["₹600 plan", "₹900 plan", "Keep the old one"]);
  const told = await sql.query("select recipient_id, event_type from public.chore_notifications where record_id = $1", [poll]);
  assert.deepEqual(told.rows, [{ recipient_id: admin, event_type: "notice_posted" }], "everyone but the author is told");

  const options = await sql.query("select id, label from public.poll_options where notice_id = $1 order by position", [poll]);
  await asUser(sql, admin, "select public.vote_poll($1, $2, $3)", [home, poll, options.rows[0].id]);
  await asUser(sql, newcomer, "select public.vote_poll($1, $2, $3)", [home, poll, options.rows[0].id]);
  await asUser(sql, admin, "select public.vote_poll($1, $2, $3)", [home, poll, options.rows[1].id]);
  const tally = await sql.query("select label, count(vote.voter_id)::int as votes from public.poll_options o left join public.poll_votes vote on vote.option_id = o.id where o.notice_id = $1 group by o.label, o.position order by o.position", [poll]);
  assert.deepEqual(tally.rows.map((row) => row.votes), [1, 1, 0], "changing a vote moves it, it does not add one");
  await assert.rejects(asUser(sql, admin, "select public.vote_poll($1, $2, $3)", [home, note, options.rows[0].id]), /does not exist/);
  await assert.rejects(asUser(sql, outsider, "select public.vote_poll($1, $2, $3)", [home, poll, options.rows[0].id]), /not a member/);

  await assert.rejects(asUser(sql, memberFour, "select public.manage_notice($1, $2, 'close')", [home, poll]), /not a member/);
  await asUser(sql, admin, "select public.manage_notice($1, $2, 'close')", [home, poll]);
  await assert.rejects(asUser(sql, newcomer, "select public.vote_poll($1, $2, $3)", [home, poll, options.rows[2].id]), /closed/);
  await assert.rejects(asUser(sql, newcomer, "select public.manage_notice($1, $2, 'delete')", [home, note]), /author or an administrator/);
  await assert.rejects(asUser(sql, newcomer, "select public.manage_notice($1, $2, 'unpin')", [home, note]), /Only an administrator/);
  await asUser(sql, newcomer, "select public.manage_notice($1, $2, 'delete')", [home, poll]);
  const left = await sql.query("select (select count(*) from public.poll_options)::int as options, (select count(*) from public.poll_votes)::int as votes, (select count(*) from public.notices)::int as notices");
  assert.deepEqual(left.rows, [{ options: 0, votes: 0, notices: 1 }], "deleting a poll removes its options and votes");
});

test("money notifications reach only the people involved, with their own amounts", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const expense = randomUUID();
  const split = JSON.stringify([admin, newcomer].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, admin, "select public.save_household_expense($1, $2, null, 'Electricity', 'Utilities', 120000, $3, current_date, 'equal', $4::jsonb, null)", [home, expense, admin, split]);
  const told = await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'expense_added' and record_id = $1", [expense]);
  assert.deepEqual(told.rows, [{ recipient_id: newcomer, message: "Roommate 1 paid ₹1,200 for Electricity. Your share: ₹600." }],
    "memberFour is not in the split, so they are not told");

  // Someone else adds an expense that the admin paid: the payer hears how much is owed back.
  const second = randomUUID();
  await asUser(sql, newcomer, "select public.save_household_expense($1, $2, null, 'Gas', 'Utilities', 90000, $3, current_date, 'equal', $4::jsonb, null)", [home, second, admin, split]);
  const payerNote = await sql.query("select message from public.chore_notifications where record_id = $1 and recipient_id = $2", [second, admin]);
  assert.match(payerNote.rows[0].message, /Roommate 3 added Gas \(₹900\), paid by you\. You are owed ₹450\./);

  const payment = randomUUID();
  await asUser(sql, newcomer, "select public.report_payment($1, $2, $3, $4, 15000)", [home, payment, newcomer, admin]);
  const sent = await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'payment_sent'");
  assert.deepEqual(sent.rows, [{ recipient_id: admin, message: "Roommate 3 says they paid you ₹150. Please confirm." }]);
  await asUser(sql, admin, "select public.confirm_payment($1, $2, true)", [home, payment]);
  const confirmed = await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'settled'");
  assert.deepEqual(confirmed.rows, [{ recipient_id: newcomer, message: "Roommate 1 confirmed your ₹150 payment." }]);
});

test("an open payment can be cancelled by either person, which tells the other and stops reminders", async (t) => {
  const { sql, home } = await domainHousehold(t, [newcomer, memberFour]);
  const split = JSON.stringify([admin, newcomer].map((member_id) => ({ member_id, basis: 1 })));
  await asUser(sql, admin, "select public.save_household_expense($1, $2, null, 'Rent', 'Rent', 2000, $3, current_date, 'equal', $4::jsonb, null)", [home, randomUUID(), newcomer, split]);
  const payment = randomUUID();
  await asUser(sql, admin, "select public.report_payment($1, $2, $3, $4, 500)", [home, payment, admin, newcomer]);
  await assert.rejects(asUser(sql, memberFour, "select public.cancel_payment($1, $2)", [home, payment]), /Only a participant or administrator/);
  await asUser(sql, admin, "select public.cancel_payment($1, $2)", [home, payment]);
  const told = await sql.query("select recipient_id, message from public.chore_notifications where event_type = 'payment_cancelled'");
  assert.equal(told.rows.length, 1);
  assert.equal(told.rows[0].recipient_id, newcomer);
  assert.match(told.rows[0].message, /cancelled the ₹5 payment/);
  assert.equal((await sql.query("select state from public.settlements where id = $1", [payment])).rows[0].state, "cancelled");
  await assert.rejects(asUser(sql, admin, "select public.cancel_payment($1, $2)", [home, payment]), /already closed/);
  await sql.exec("update public.settlements set created_at = now() - interval '2 days'");
  await sql.exec("select private.send_payment_reminders()");
  assert.equal((await sql.query("select count(*)::int as n from public.chore_notifications where event_type = 'settlement_reminder'")).rows[0].n, 0, "no reminder for a cancelled payment");
});

test("private expenses can only be read and changed by their owner", async (t) => {
  const { sql } = await domainHousehold(t, [newcomer]);
  const add = (user, owner) => asUser(sql, user, "insert into public.personal_expenses (owner_id, description, category, amount_paise, spent_on) values ($1, 'Haircut', 'Personal', 30000, current_date) returning id", [owner]);
  const [{ id }] = await add(newcomer, newcomer);
  await assert.rejects(add(admin, newcomer), /row-level security/, "nobody can add one in someone else's name");
  assert.deepEqual(await asUser(sql, admin, "select id from public.personal_expenses"), [], "not even an administrator can read it");
  assert.deepEqual(await asUser(sql, newcomer, "select id from public.personal_expenses"), [{ id }]);
  assert.deepEqual(await asUser(sql, admin, "delete from public.personal_expenses where id = $1 returning id", [id]), [], "nor remove it");
  assert.deepEqual(await asUser(sql, admin, "update public.personal_expenses set amount_paise = 1 where id = $1 returning id", [id]), []);
  assert.deepEqual(await asUser(sql, null, "select id from public.personal_expenses").catch(() => []), []);
  const balances = await asUser(sql, admin, "select * from public.household_balances((select household_id from public.household_members where user_id = $1 limit 1))", [admin]);
  assert.ok(balances.every((row) => Number(row.net_paise) === 0), "it never touches the shared balances");
  assert.equal((await sql.query("select count(*)::int as n from public.household_activity where record_id = $1", [id])).rows[0].n, 0);
});

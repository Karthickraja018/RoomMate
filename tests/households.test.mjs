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
    const domain = (await readdir(migrationDirectory)).filter((file) => /^20261209.*\.sql$/.test(file)).sort();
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

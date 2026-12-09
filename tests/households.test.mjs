import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = await readFile(new URL("../supabase/migrations/202612060001_households.sql", import.meta.url), "utf8");
const choreMigration = await readFile(new URL("../supabase/migrations/202612060002_chores.sql", import.meta.url), "utf8");
const ids = Array.from({ length: 9 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
const [admin, outsider, newcomer, memberFour, memberFive, memberSix, memberSeven, secondAdmin] = ids;

async function database(t) {
  const sql = new PGlite();
  t.after(() => sql.close());
  await sql.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
  `);
  await sql.exec(migration);
  await sql.exec(choreMigration);
  for (const [index, id] of ids.entries()) {
    await sql.query("insert into auth.users values ($1, jsonb_build_object('display_name', $2::text))", [id, `Roommate ${index + 1}`]);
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

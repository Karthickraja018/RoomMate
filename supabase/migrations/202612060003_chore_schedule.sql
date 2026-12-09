create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'roommate-generate-recurring-chores',
  '* * * * *',
  $job$select private.generate_recurring_tasks();$job$
);

-- A payment request that nobody has answered for a day nudges the roommate who has to act on it, once.
alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder'
));

create unique index chore_notification_settlement_reminder_once
  on public.chore_notifications (household_id, record_id, recipient_id)
  where event_type = 'settlement_reminder';

create function private.send_payment_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.chore_notifications (household_id, recipient_id, record_id, event_type)
  select payment.household_id,
    case when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end,
    payment.id, 'settlement_reminder'
  from public.settlements payment
  join public.household_members member on member.household_id = payment.household_id
    and member.user_id = case when payment.recorded_by = payment.sender_id then payment.receiver_id else payment.sender_id end
    and member.active
  where payment.state = 'requested'
    and payment.created_at <= now() - interval '1 day' and payment.created_at > now() - interval '14 days'
  on conflict do nothing;
$$;
revoke all on function private.send_payment_reminders() from public, anon, authenticated;
select cron.schedule('roommate-payment-reminders', '0 * * * *', $job$select private.send_payment_reminders();$job$);

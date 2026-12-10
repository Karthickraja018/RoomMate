-- Either person, or an administrator, can withdraw a payment that is still open: a request, or a "paid" that nobody has confirmed.
alter table public.chore_notifications drop constraint chore_notifications_event_type_check;
alter table public.chore_notifications add check (event_type in (
  'assigned', 'replacement_open', 'replacement_escalated', 'replacement_claimed', 'replacement_assigned',
  'swap_requested', 'swap_accepted', 'swap_declined', 'swap_closed',
  'review_requested', 'review_approved', 'review_rejected', 'availability_changed',
  'deadline_soon', 'deadline_passed', 'grocery_added', 'grocery_requested', 'grocery_assigned', 'grocery_purchased',
  'expense_added', 'settlement_requested', 'settled', 'settlement_reminder', 'grocery_list_shared',
  'payment_sent', 'payment_declined', 'bill_upcoming', 'bill_due', 'weekly_summary', 'notice_posted', 'payment_cancelled'
));

create function public.cancel_payment(target_household uuid, target_settlement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare payment public.settlements%rowtype; actor uuid := auth.uid(); other uuid;
begin
  perform 1 from public.households where id = target_household for update;
  if not private.is_household_member(target_household) then raise exception 'An active household membership is required'; end if;
  select * into payment from public.settlements where household_id = target_household and id = target_settlement;
  if not found or payment.state not in ('requested', 'sent') then raise exception 'This payment is already closed'; end if;
  if actor not in (payment.sender_id, payment.receiver_id, payment.recorded_by)
    and not private.is_household_member(target_household, true) then
    raise exception 'Only a participant or administrator can cancel this payment';
  end if;
  update public.settlements set state = 'cancelled', resolved_at = now() where id = target_settlement;
  insert into public.household_activity (household_id, actor_id, event_type, record_id)
    values (target_household, actor, 'payment_cancelled', target_settlement);
  -- Tell whoever else was waiting on it.
  for other in select distinct person from unnest(array[payment.sender_id, payment.receiver_id]) person where person is distinct from actor loop
    perform private.notify_one(target_household, 'payment_cancelled', null, target_settlement, other,
      private.display(actor) || ' cancelled the ' || private.rupees(payment.amount_paise) || ' payment between '
        || private.display(payment.sender_id) || ' and ' || private.display(payment.receiver_id) || '.');
  end loop;
end;
$$;

revoke all on function public.cancel_payment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cancel_payment(uuid, uuid) to authenticated;

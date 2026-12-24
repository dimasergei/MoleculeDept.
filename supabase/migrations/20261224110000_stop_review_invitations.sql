-- The storefront has no customer reviews and no longer pays store credit for one.
-- A delivered order must not queue emails that offer either. Past invitations,
-- reviews and credits are kept.
drop trigger if exists commerce_review_invitation on public.commerce_invoices;

update public.commerce_notifications
   set state = 'skipped', last_error = 'reviews_closed', updated_at = now()
 where event_action in ('review_invitation', 'guest_review_invitation', 'product_review_reminder')
   and state in ('queued', 'failed');

-- Stripe is the only way to pay. Applied to production on 2026-12-24,
-- ahead of the release that enforces the same rule in lib/pure-payment-policy.js. The rows stay, because past invoices,
-- refunds and reports refer to them.
with closed as (
  update public.commerce_payment_methods
  set active=false,version=version+1,updated_at=now()
  where active and coalesce(native_provider,provider_key,kind) not in ('pure_gateway','stripe')
  returning id,version
)
insert into public.commerce_events(method_id,action,actor,details)
select id,'pause_method','migration:stripe-only',jsonb_build_object('previous_version',version-1) from closed;

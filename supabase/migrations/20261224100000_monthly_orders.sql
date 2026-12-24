-- Monthly orders. A customer who chooses monthly delivery at checkout agrees to be charged for the same order each
-- month. The first paid order starts the plan. Each renewal is a normal order, placed and charged by the signed worker
-- through the customer's saved Stripe payment method. No payment details are stored here.
create table public.store_subscriptions (
 id uuid primary key references public.commerce_invoices(id),
 customer_id uuid not null references auth.users(id),
 status text not null default 'active' check(status in ('active','paused','canceled')),
 -- The most a renewal may charge. A higher total pauses the plan instead.
 total_cents integer not null check(total_cents between 50 and 100000000),
 cycle integer not null default 1 check(cycle>0),
 tries integer not null default 0 check(tries>=0),
 next_at timestamptz not null,
 reminded_for timestamptz,
 last_invoice_id uuid not null references public.commerce_invoices(id),
 open_invoice_id uuid references public.commerce_invoices(id),
 pause_reason text check(pause_reason in ('payment_failed','price_changed','unavailable','account','refunded')),
 notice text check(notice in ('started','payment_failed','paused','canceled')),
 lease_until timestamptz,
 version integer not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index store_subscriptions_customer_idx on public.store_subscriptions(customer_id,created_at desc);
create index store_subscriptions_last_invoice_idx on public.store_subscriptions(last_invoice_id);
create index store_subscriptions_open_invoice_idx on public.store_subscriptions(open_invoice_id);
create index store_subscriptions_due_idx on public.store_subscriptions(next_at) where status='active';
create index store_subscriptions_notice_idx on public.store_subscriptions(updated_at) where notice is not null;
alter table public.store_subscriptions enable row level security;
revoke all on public.store_subscriptions from public,anon,authenticated,service_role;
grant select on public.store_subscriptions to service_role;
grant update(status,tries,next_at,reminded_for,open_invoice_id,pause_reason,notice,lease_until,version,updated_at)
 on public.store_subscriptions to service_role;

-- Only a recorded payment starts or advances a plan. A plan the customer canceled stays canceled.
create function commerce_internal.record_monthly_order()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare plan uuid:=coalesce((new.request_data->>'monthly_order_of')::uuid,new.id);
begin
 if new.status='paid' and plan=new.id then
  insert into public.store_subscriptions(id,customer_id,total_cents,next_at,last_invoice_id,notice)
  values(new.id,new.customer_id,new.total_cents,now()+interval '1 month',new.id,'started') on conflict (id) do nothing;
 elsif new.status='paid' then
  update public.store_subscriptions set
   status=case when status='canceled' then status else 'active' end,
   cycle=cycle+1,tries=0,last_invoice_id=new.id,open_invoice_id=null,pause_reason=null,
   notice=case when notice='payment_failed' then null else notice end,reminded_for=null,
   next_at=case when next_at+interval '1 month'>now()+interval '7 days' then next_at+interval '1 month' else now()+interval '1 month' end,
   version=version+1,updated_at=now()
  where id=plan and customer_id=new.customer_id and last_invoice_id<>new.id;
 elsif new.status='refunded' then
  update public.store_subscriptions set status='paused',pause_reason='refunded',notice='paused',version=version+1,updated_at=now()
  where id=plan and last_invoice_id=new.id and status='active';
 end if;
 return new;
end $$;
revoke all on function commerce_internal.record_monthly_order() from public,anon,authenticated,service_role;
create trigger record_monthly_order after update of status on public.commerce_invoices for each row
when (new.status in ('paid','refunded') and new.status is distinct from old.status and new.request_data ? 'monthly')
execute function commerce_internal.record_monthly_order();

-- A renewal is charged moments after it is placed, so "payment pending" would be wrong. The plan sends its own messages.
create function commerce_internal.quiet_monthly_renewal()
returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if exists(select 1 from public.commerce_invoices i where i.id=new.invoice_id and i.request_data ? 'monthly_order_of') then
  new.state:='skipped';
 end if;
 return new;
end $$;
revoke all on function commerce_internal.quiet_monthly_renewal() from public,anon,authenticated,service_role;
create trigger quiet_monthly_renewal before insert on public.commerce_notifications for each row
when (new.event_action in ('checkout_placed','checkout_reminder')) execute function commerce_internal.quiet_monthly_renewal();

-- The signed worker also wakes for monthly orders, and it calls the store at its current address. The old address no
-- longer answers. Job name, cadence, Vault secret and the other wake conditions are unchanged.
do $patch$
declare
 routine regprocedure; f text;
 wake text:=$old$ then return null;end if;
 select decrypted_secret into signing_key$old$;
begin
 f:=pg_get_functiondef('commerce_internal.dispatch_due_invoice_emails()'::regprocedure);
 if (length(f)-length(replace(f,wake,'')))/length(wake)<>1 then raise exception 'Unexpected worker dispatcher'; end if;
 execute replace(f,wake,$new$ and not exists(select 1 from public.store_subscriptions where (lease_until is null or lease_until<=now())
  and (notice is not null or (status='active' and (next_at<=now() or (next_at<=now()+interval '5 days' and reminded_for is null)))))
$new$||wake);
 for routine in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('commerce_internal','pure_admin') and p.prosrc like '%https://getpurelabs.com/api/%' loop
  execute replace(pg_get_functiondef(routine),'https://getpurelabs.com/api/','https://www.moleculedept.com/api/');
 end loop;
end $patch$;

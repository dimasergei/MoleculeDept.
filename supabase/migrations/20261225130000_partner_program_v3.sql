begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Each partner keeps the rates they accepted. The defaults are the earlier terms, so
-- every partner who joined before this migration stays on 40%, 10% and 20%.
alter table public.commerce_partners
  add column first_order_bps integer not null default 4000 check (first_order_bps between 0 and 5000),
  add column repeat_order_bps integer not null default 1000 check (repeat_order_bps between 0 and 5000),
  add column customer_discount_bps integer not null default 2000 check (customer_discount_bps between 0 and 5000);
alter table public.commerce_partner_commissions
  drop constraint commerce_partner_commissions_rate_bps_check,
  add constraint commerce_partner_commissions_rate_bps_check check (rate_bps between 0 and 5000);
alter table public.commerce_partner_payout_preferences
  drop constraint commerce_partner_payout_preferences_terms_version_check,
  add constraint commerce_partner_payout_preferences_terms_version_check
    check (terms_version in ('partner-2026-12-v2','partner-2026-12-v3'));

-- New partners join on the current terms only. Joining again never changes an existing partner.
create or replace function public.commerce_join_partner(p_customer uuid,p_code text,p_terms text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare p public.commerce_partners%rowtype;
begin
  if p_customer is null or p_code is null or p_code !~ '^[A-Z0-9][A-Z0-9_-]{2,23}$'
    or p_code in ('BOGO','ADMIN','ALTAPURE','ALTAPURELABS','SUPPORT','GOLD','PLATINUM')
    or p_terms is distinct from 'partner-2026-12-v3' then
    raise exception 'Invalid enrollment' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer::text,61));
  select * into p from public.commerce_partners where customer_id=p_customer;
  if not found then
    insert into public.commerce_partners(customer_id,code,terms_version,first_order_bps,repeat_order_bps,customer_discount_bps)
      values(p_customer,p_code,p_terms,3000,1000,1500) returning * into p;
    insert into public.commerce_partner_codes(code,partner_id) values(p_code,p_customer);
  end if;
  return jsonb_build_object('code',p.code,'status',p.status,'created_at',p.created_at);
end;
$$;
revoke all on function public.commerce_join_partner(uuid,text,text) from public,anon,authenticated;
grant execute on function public.commerce_join_partner(uuid,text,text) to service_role;

-- Change one line in each installed function and leave the rest as it is. The migration
-- stops if a function is not the one it expects.
create function pg_temp.edit(target regprocedure, before text, after text) returns void
language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
  if length(definition)-length(replace(definition,before,''))<>length(before) then
    raise exception 'Expected one match in %',target;
  end if;
  execute replace(definition,before,after);
end $$;

select pg_temp.edit('commerce_internal.partner_order_transition()'::regprocedure,
  'rate:=case when first_id=new.id then 4000 else 1000 end;',
  'select case when first_id=new.id then p.first_order_bps else p.repeat_order_bps end into strict rate
    from public.commerce_partners p where p.customer_id=pid;');

select pg_temp.edit('commerce_internal.validate_membership_checkout(jsonb)'::regprocedure,
  'coupon_rate:=2000;',
  'select p.customer_discount_bps into strict coupon_rate from public.commerce_partners p
        where p.customer_id=(pricing->''referral''->>''partner_id'')::uuid;');

-- A partner accepts payouts under the terms they joined on. Partners from before v2 move to v2, as before.
select pg_temp.edit('public.commerce_partner_save_payout_preference(uuid,text,text,text,boolean)'::regprocedure,
  'p_terms_version is distinct from ''partner-2026-12-v2'' or',
  'p_terms_version is distinct from coalesce((select case when c.terms_version=''partner-2026-12-v3'' then c.terms_version end
      from public.commerce_partners c where c.customer_id=p_partner),''partner-2026-12-v2'') or');
select pg_temp.edit('public.commerce_prepare_partner_payout(uuid,uuid,text,text)'::regprocedure,
  'preference.terms_version is distinct from ''partner-2026-12-v2''',
  'preference.terms_version not in (''partner-2026-12-v2'',''partner-2026-12-v3'')');
select pg_temp.edit('public.commerce_start_partner_payout(uuid,integer)'::regprocedure,
  'p.terms_version=''partner-2026-12-v2''',
  'p.terms_version in (''partner-2026-12-v2'',''partner-2026-12-v3'')');

commit;

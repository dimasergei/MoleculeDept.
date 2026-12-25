begin;
-- Lets the owner pause a partner who breaks the terms, and open the account again. A paused partner's codes stop
-- working and new orders earn nothing. Commission already recorded and payouts already started are not changed.
create or replace function public.commerce_partner_set_status(p_partner uuid,p_status text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare p public.commerce_partners%rowtype;
begin
 if p_partner is null or p_status is null or p_status not in ('active','suspended') then
  raise exception 'Invalid partner status' using errcode='22023';
 end if;
 update public.commerce_partners set status=p_status where customer_id=p_partner returning * into p;
 if not found then raise exception 'Partner not found' using errcode='P0001'; end if;
 return jsonb_build_object('customer_id',p.customer_id,'status',p.status);
end $$;
revoke all on function public.commerce_partner_set_status(uuid,text) from public,anon,authenticated;
grant execute on function public.commerce_partner_set_status(uuid,text) to service_role;
commit;

-- Card orders use the same recipient/claim ledger as wires. No direct table
-- writes or payment-state RPCs are granted to the browser.
create unique index if not exists pure_gift_card_session
 on public.pure_gift_orders ((payment->>'provider_session_id'))
 where payment->>'provider'='pure_gateway';

create or replace function public.pure_gift_card(p_id uuid,p_action text,p_data jsonb)
returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp
as $$
declare
  g public.pure_gift_orders%rowtype;
  buyer uuid := (p_data->>'purchaser_id')::uuid;
  tag text := p_data->>'account_tag';
  region text := p_data->>'country';
  method uuid;
  delivery date;
  today date := (now() at time zone 'UTC')::date;
  session_id text := p_data->>'provider_session_id';
  evidence jsonb := p_data->'evidence';
  charge text := evidence->>'chargeId';
  refund jsonb := evidence->'refund';
  confirmation jsonb;
begin
  if coalesce(tag,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'Unknown payment account' using errcode='22023';
  end if;
  if p_action in ('options','create') then
    select m.id into method
      from public.commerce_payment_methods m
      join public.commerce_gateway_accounts a on a.method_id=m.id
     where m.active and m.native_provider='pure_gateway' and m.kind='hosted_link'
       and m.currency='USD' and m.sale_scope in ('goods','both')
       and a.provider='pure_gateway' and a.mode='live' and a.account_tag=tag
       and region in ('US','CA') and region=any(a.countries)
     order by m.display_order,m.id limit 1 for share of m,a;
    if method is null or public.pure_gift_delivery_ready() is not true then
      if p_action='options' then return 'false'::jsonb; end if;
      raise exception 'Card checkout is temporarily unavailable' using errcode='P0001';
    end if;
    if p_action='options' then return 'true'::jsonb; end if;
    if buyer is null or p_id is null or p_data->'consent' is distinct from 'true'::jsonb
      or coalesce(p_data->>'design','') not in ('ruby','ocean','iris','graphite') then
      raise exception 'Invalid gift details' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('gift-customer:'||buyer::text,0));
    select * into g from public.pure_gift_orders where id=p_id for update;
    if found then
      if g.purchaser_id<>buyer or g.digest is distinct from p_data->>'digest'
        or g.payment->>'provider' is distinct from 'pure_gateway'
        or g.payment->>'account_tag' is distinct from tag then
        raise exception 'Request details changed' using errcode='23505';
      end if;
      return to_jsonb(g);
    end if;
    delivery := (p_data->>'send_date')::date;
    if delivery is null or delivery not between today and today+28 then
      raise exception 'Choose a date within 28 days' using errcode='22023';
    end if;
    if (select count(*) from public.pure_gift_orders where purchaser_id=buyer
       and status='pending' and created_at>now()-interval '24 hours')>=10 then
      raise exception 'Too many pending gift orders' using errcode='P0001';
    end if;
    insert into public.pure_gift_orders (id,purchaser_id,purchaser_email,recipient_email,recipient_name,
      note,amount_cents,send_date,digest,method_id,payment)
    values (p_id,buyer,p_data->>'purchaser_email',p_data->>'recipient_email',
      coalesce(p_data->>'recipient_name',''),coalesce(p_data->>'note',''),
      (p_data->>'amount_cents')::integer,delivery,p_data->>'digest',method,
      jsonb_build_object('provider','pure_gateway','account_tag',tag,'design',p_data->>'design'))
    returning * into g;
    return to_jsonb(g);
  end if;

  select * into g from public.pure_gift_orders where id=p_id for update;
  if not found or g.payment->>'provider' is distinct from 'pure_gateway'
    or g.payment->>'account_tag' is distinct from tag then
    raise exception 'Card order unavailable' using errcode='P0002';
  end if;
  if coalesce(session_id,'') !~ '^pi_[A-Za-z0-9_]{6,120}$' then
    raise exception 'Invalid payment session' using errcode='22023';
  end if;
  if p_action='bind' and g.purchaser_id=buyer and g.status='pending'
      and not (g.payment ? 'provider_session_id') then
    update public.pure_gift_orders set payment=payment||jsonb_build_object('provider_session_id',session_id)
      where id=p_id returning * into g;
    return to_jsonb(g);
  end if;
  if g.payment->>'provider_session_id' is distinct from session_id then
    raise exception 'Payment session mismatch' using errcode='P0001';
  end if;
  if p_action='bind' and g.purchaser_id=buyer then return to_jsonb(g); end if;
  if evidence->>'paymentIntentId' is distinct from session_id
    or evidence#>>'{metadata,orderId}' is distinct from p_id::text
    or evidence->'livemode' is distinct from 'true'::jsonb
    or evidence->>'currency' is distinct from 'usd'
    or evidence->'amount' is distinct from to_jsonb(g.amount_cents) then
    raise exception 'Payment verification failed' using errcode='P0001';
  end if;
  if p_action='canceled' and evidence->>'status'='canceled'
      and evidence->'amountReceived'='0'::jsonb and evidence->'amountRefunded'='0'::jsonb
      and g.status in ('pending','cancelled') then
    perform public.pure_gift_transition(p_id,'cancel',jsonb_build_object('confirmed',true,'customer_id',g.purchaser_id));
  else
    if evidence->>'status' is distinct from 'succeeded'
      or evidence->'amountReceived' is distinct from to_jsonb(g.amount_cents)
      or coalesce(charge,'') !~ '^(ch|py)_[A-Za-z0-9]{6,100}$'
      or (g.payment_reference is not null and g.payment_reference<>charge) then
      raise exception 'Payment was not confirmed' using errcode='P0001';
    end if;
    confirmation:=jsonb_build_object('currency','USD','amount_cents',g.amount_cents,'confirmed',true);
    if p_action='paid' and evidence->'amountRefunded'='0'::jsonb
        and coalesce(refund,'null'::jsonb)='null'::jsonb then
      -- The existing row-locked ledger only accepts pending -> funded.
      if g.status='pending' then
        perform public.pure_gift_transition(p_id,'fund',confirmation||jsonb_build_object('reference',charge));
      end if;
    elsif p_action in ('refunded','refund_pending','refund_review') then
      -- Reserve an unspent gift before closing the refund. An already-spent
      -- balance requires reconciliation and must never be debited twice.
      if g.status='pending' then
        update public.pure_gift_orders set status='refund_pending',payment_reference=charge where id=p_id;
      elsif g.status in ('funded','claimed') then
        perform public.pure_gift_transition(p_id,'refund_start',confirmation);
      end if;
      if p_action='refunded' and evidence->'amountRefunded'=to_jsonb(g.amount_cents)
          and refund->>'status'='succeeded' and refund->'amount'=to_jsonb(g.amount_cents)
          and refund->>'id' ~ '^re_[A-Za-z0-9]{6,120}$' then
        perform public.pure_gift_transition(p_id,'refund_finish',confirmation||jsonb_build_object('reference',refund->>'id'));
      end if;
    else
      raise exception 'Unconfirmed card outcome' using errcode='P0001';
    end if;
  end if;
  select * into g from public.pure_gift_orders where id=p_id;
  return to_jsonb(g);
end;
$$;
revoke all on function public.pure_gift_card(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.pure_gift_card(uuid,text,jsonb) to service_role;

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Follow-up to 20261225220000_order_returns.sql. A new return brings an archived
-- order back, an address that was replaced is never emailed late, and a request
-- on an order that was refunded without a parcel can be closed.
create or replace function public.commerce_admin_return_order(p_invoice uuid, p_version integer, p_step text, p_data jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  r public.commerce_invoices%rowtype;
  next_status text;
  details jsonb;
  field record;
begin
  if p_step is null or p_step not in ('request','approve','decline','tracking','receive','close')
     or p_note is null or length(trim(p_note)) < 8 or length(p_note) > 1000 then
    raise exception 'Choose a return step and enter an audit note' using errcode = '22023';
  end if;
  select * into r from public.commerce_invoices where id = p_invoice for update;
  if r.id is null or r.version is distinct from p_version then
    raise exception 'Order changed or is unavailable' using errcode = 'PT409';
  end if;
  -- Only goods that left the building can come back. A refund may be recorded
  -- before the parcel arrives, so the later steps still work on a refunded order.
  if r.kind <> 'goods' or r.cancellation_status is not null
     or not (r.status in ('shipped','delivered') or (r.status = 'refunded' and p_step in ('tracking','receive','close'))) then
    raise exception 'This order cannot be returned' using errcode = 'PT409';
  end if;
  next_status := case
    when p_step = 'request' and coalesce(r.return_status,'closed') in ('declined','closed') then 'requested'
    -- Approving again replaces an address that was sent out wrong.
    when p_step = 'approve' and coalesce(r.return_status,'closed') <> 'received' then 'approved'
    when p_step = 'decline' and r.return_status = 'requested' then 'declined'
    when p_step = 'tracking' and r.return_status = 'approved' then 'approved'
    when p_step = 'receive' and r.return_status = 'approved' then 'received'
    when p_step = 'close' and r.return_status in ('approved','received') then 'closed'
    -- Refunded without sending anything back: there is nothing left to approve or decline.
    when p_step = 'close' and r.return_status = 'requested' and r.status = 'refunded' then 'closed'
  end;
  if next_status is null then
    raise exception 'This return is not ready for that step' using errcode = 'PT409';
  end if;

  details := case when coalesce(r.return_status,'closed') in ('declined','closed')
    then jsonb_build_object('requested_at', now()) else r.return_details end;
  if p_step = 'approve' then
    if jsonb_typeof(p_data) is distinct from 'object' then
      raise exception 'Enter the return address' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_object_keys(p_data) k
               where k not in ('name','line1','line2','city','region','postal_code','country')) then
      raise exception 'Unexpected address field' using errcode = '22023';
    end if;
    for field in select * from (values ('name',2,120),('line1',3,180),('line2',0,180),('city',2,80),
      ('region',1,80),('postal_code',2,20),('country',2,2)) as f(name, least_length, most_length) loop
      if jsonb_typeof(p_data->field.name) is distinct from 'string' or p_data->>field.name ~ '[[:cntrl:]]'
         or length(p_data->>field.name) not between field.least_length and field.most_length then
        raise exception 'The return address is incomplete' using errcode = '22023';
      end if;
    end loop;
    details := details || jsonb_build_object('address', p_data, 'approved_at', now());
  elsif p_step = 'tracking' then
    if jsonb_typeof(p_data->'carrier') is distinct from 'string' or jsonb_typeof(p_data->'tracking_number') is distinct from 'string'
       or length(p_data->>'carrier') not between 2 and 100 or length(p_data->>'tracking_number') not between 4 and 160
       or ((p_data->>'carrier') || (p_data->>'tracking_number')) ~ '[[:cntrl:]]' then
      raise exception 'Enter the carrier and tracking number' using errcode = '22023';
    end if;
    details := details || jsonb_build_object('carrier', p_data->>'carrier', 'tracking_number', p_data->>'tracking_number');
  elsif p_step = 'receive' then
    details := details || jsonb_build_object('received_at', now());
  elsif p_step in ('decline','close') then
    details := details || jsonb_build_object('closed_at', now());
  end if;

  update public.commerce_invoices set return_status = next_status, return_details = details,
    -- A new return is open work, so an archived order comes back to the lists.
    archived_at = case when p_step in ('request','approve') then null else archived_at end,
    version = version + 1, updated_at = now() where id = r.id;
  -- An address that is still waiting to be sent must not go out after it was
  -- replaced, or after the parcel arrived or the return was closed. A send that
  -- stopped halfway ('sending') counts too: the worker picks it up again when its
  -- lease ends, and the old address would then arrive last.
  if p_step in ('approve','receive','close') then
    update public.commerce_notifications set state = 'skipped', last_error = 'return_changed',
      claim_token = null, lease_until = null, updated_at = now()
    where invoice_id = r.id and event_action = 'return_approved' and state in ('queued','failed','sending');
  end if;
  insert into public.commerce_events(invoice_id, action, actor, details)
  values (r.id, case p_step when 'tracking' then 'return_tracking' else 'return_' || next_status end, 'admin:returns',
    jsonb_strip_nulls(jsonb_build_object('from', r.return_status, 'to', next_status, 'note', trim(p_note),
      'data', case when p_step in ('approve','tracking') then p_data end)));
  return jsonb_build_object('id', r.id, 'version', r.version + 1, 'return_status', next_status);
end $$;

create or replace function commerce_internal.queue_invoice_notification()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare r public.commerce_invoices%rowtype; s jsonb; a text;
begin
 if new.invoice_id is null or new.action not in ('checkout_placed','requested','issued','accepted','payment_recorded','full_refund_recorded','status_changed','return_approved','return_received') then return new; end if;
 select * into r from public.commerce_invoices where id=new.invoice_id;
 s:=jsonb_build_object('id',r.id,'public_order_number',r.public_order_number,'customer_email',r.customer_email,'customer_name',r.customer_name,
  'kind',r.kind,'plan',r.plan,'status',r.status,'currency',r.currency,'total_cents',r.total_cents,
  'expires_at',r.expires_at,'tracking_carrier',r.tracking_carrier,'tracking_number',r.tracking_number,
  'event_at',new.created_at,'checkout_version',r.checkout_version);
 if new.action in ('return_approved','return_received') then s:=s||jsonb_build_object('return_address',r.return_details->'address',
  -- True when the customer may already hold an earlier address for this return.
  'return_corrected',new.action='return_approved' and coalesce(new.details->>'from'='approved',false) and exists(
   select 1 from public.commerce_notifications n where n.invoice_id=r.id and n.event_action='return_approved' and n.attempts>0)); end if;
 foreach a in array array['customer','admin'] loop
  -- Staff need the request/acceptance alerts; customers get every meaningful state.
  if (a='admin' and new.action in ('checkout_placed','requested','accepted','payment_recorded')) or (a='customer' and new.action<>'accepted') then
   insert into public.commerce_notifications(event_id,invoice_id,audience,event_action,snapshot)
   values(new.id,r.id,a,new.action,s) on conflict(event_id,audience) do nothing;
  end if;
 end loop;
 return new;
end $$;
commit;

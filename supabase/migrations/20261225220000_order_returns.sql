begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- A return runs beside the order status, never instead of it: a returned order
-- is still delivered, and usually refunded afterwards. The details hold only
-- what the customer may see. Staff notes stay in commerce_events.
alter table public.commerce_invoices
  add column return_status text,
  add column return_details jsonb,
  add constraint commerce_return_state_check check (
    (return_status is null) = (return_details is null)
    and (return_status is null or (
      return_status in ('requested','approved','received','declined','closed')
      and jsonb_typeof(return_details) = 'object' and octet_length(return_details::text) <= 4096
      and (return_status not in ('approved','received') or return_details ? 'address')))
  );

create function public.commerce_admin_return_order(p_invoice uuid, p_version integer, p_step text, p_data jsonb, p_note text)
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
    version = version + 1, updated_at = now() where id = r.id;
  insert into public.commerce_events(invoice_id, action, actor, details)
  values (r.id, case p_step when 'tracking' then 'return_tracking' else 'return_' || next_status end, 'admin:returns',
    jsonb_strip_nulls(jsonb_build_object('from', r.return_status, 'to', next_status, 'note', trim(p_note),
      'data', case when p_step in ('approve','tracking') then p_data end)));
  return jsonb_build_object('id', r.id, 'version', r.version + 1, 'return_status', next_status);
end $$;
revoke all on function public.commerce_admin_return_order(uuid,integer,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.commerce_admin_return_order(uuid,integer,text,jsonb,text) to service_role;

-- The customer hears about an approved return, with the address to use, and
-- about its arrival. The snapshot also gains the order number the account page
-- shows: without it, emails fell back to a different number made from the id.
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
 if new.action in ('return_approved','return_received') then s:=s||jsonb_build_object('return_address',r.return_details->'address'); end if;
 foreach a in array array['customer','admin'] loop
  -- Staff need the request/acceptance alerts; customers get every meaningful state.
  if (a='admin' and new.action in ('checkout_placed','requested','accepted','payment_recorded')) or (a='customer' and new.action<>'accepted') then
   insert into public.commerce_notifications(event_id,invoice_id,audience,event_action,snapshot)
   values(new.id,r.id,a,new.action,s) on conflict(event_id,audience) do nothing;
  end if;
 end loop;
 return new;
end $$;

-- An order with a return still under way stays out of the archive.
create or replace function public.commerce_admin_archive_orders(p_orders jsonb, p_archived boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  target record;
  invoice public.commerce_invoices%rowtype;
  legacy public.store_orders%rowtype;
  archive_time timestamptz := case when p_archived then now() end;
  changed_orders jsonb := '[]'::jsonb;
  skipped_orders jsonb := '[]'::jsonb;
  reason text;
  order_number text;
begin
  if p_archived is null or jsonb_typeof(p_orders) is distinct from 'array'
  then raise exception 'Invalid order selection' using errcode = '22023'; end if;
  if jsonb_array_length(p_orders) not between 1 and 200 or exists (
    select 1 from jsonb_array_elements(p_orders) item
    where jsonb_typeof(item) is distinct from 'object'
      or coalesce(item->>'source','') not in ('commerce','store')
      or coalesce(item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then raise exception 'Invalid order selection' using errcode = '22023'; end if;

  -- Lock in a stable order, so overlapping selections cannot deadlock each other.
  for target in
    select distinct item->>'source' as source, (item->>'id')::uuid as id
    from jsonb_array_elements(p_orders) item
    order by source, id
  loop
    reason := null;
    order_number := null;
    if target.source = 'commerce' then
      select * into invoice from public.commerce_invoices where id = target.id for update;
      if not found then reason := 'not_found';
      elsif (invoice.archived_at is not null) = p_archived then
        reason := case when p_archived then 'already_archived' else 'already_active' end;
      elsif p_archived and (
        not (invoice.status in ('delivered','refunded','void') or (invoice.kind = 'membership' and invoice.status = 'paid'))
        or coalesce(invoice.cancellation_status in ('pending','review'), false)
        or coalesce(invoice.return_status in ('requested','approved'), false)
        or coalesce(invoice.return_status = 'received' and invoice.status <> 'refunded', false)
      ) then reason := 'not_closed';
      else
        update public.commerce_invoices set archived_at = archive_time where id = invoice.id;
        order_number := invoice.public_order_number;
      end if;
    else
      select * into legacy from public.store_orders where id = target.id for update;
      if not found then reason := 'not_found';
      elsif coalesce(legacy.archived, false) = p_archived then
        reason := case when p_archived then 'already_archived' else 'already_active' end;
      elsif p_archived and coalesce(legacy.fulfillment_status,'') not in ('delivered','canceled')
        then reason := 'not_closed';
      else
        update public.store_orders set archived = p_archived, archived_at = archive_time where id = legacy.id;
        order_number := legacy.order_number;
      end if;
    end if;

    if reason is not null then
      skipped_orders := skipped_orders || jsonb_build_array(jsonb_build_object('id',target.id,'source',target.source,'reason',reason));
    else
      insert into public.commerce_events(invoice_id,action,actor,details)
      values (case when target.source = 'commerce' then target.id end,
        case when p_archived then 'admin_order_archived' else 'admin_order_restored' end,
        'admin:orders', jsonb_build_object('source',target.source,'order_id',target.id,'archived',p_archived));
      changed_orders := changed_orders || jsonb_build_array(jsonb_build_object(
        'id',target.id,'source',target.source,'order_number',order_number,'archived',p_archived,'archived_at',archive_time));
    end if;
  end loop;

  return jsonb_build_object('updated',jsonb_array_length(changed_orders),'orders',changed_orders,'skipped',skipped_orders);
end $$;
commit;

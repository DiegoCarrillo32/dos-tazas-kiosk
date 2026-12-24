-- ============================================================
-- Edit an order that was already sent to the Counter
--
-- Until now an unpaid order could only grow (append_to_order) or be
-- voided and rung up again. edit_order takes the order as the cashier
-- wants it to end up and makes it so:
--
--   * a line sent with its order_item_id stays: same unit price and same
--     frozen cost, only its quantity and note can change;
--   * a line sent without one is new and is priced now, by the same
--     helper every other order goes through;
--   * a line that is not sent is removed.
--
-- Only a parked order can be edited; a paid one still goes through a
-- refund. An order cannot be emptied: that is what void_order is for.
-- Any staff member can edit, exactly like void_order, and every edit
-- leaves an order_audit row with who did it and the order before/after.
--
-- Stock is only taken at payment, so an edit never moves it.
-- ============================================================

alter table public.order_audit drop constraint if exists order_audit_action_check;
alter table public.order_audit add constraint order_audit_action_check
  check (action in ('void', 'refund', 'discount', 'offline_sync', 'sync_discrepancy', 'edit'));


-- What an order holds, as it goes into the audit row.
create or replace function public._order_snapshot(p_order_id uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_amount', o.total_amount,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'order_item_id', oi.id,
               'menu_item_id', oi.menu_item_id,
               'name', mi.name,
               'quantity', oi.quantity,
               'unit_price', oi.unit_price,
               'total_price', oi.total_price,
               'notes', oi.notes,
               'modifiers', (select jsonb_agg(om.name order by om.name)
                               from public.order_item_modifiers om
                               where om.order_item_id = oi.id)
             ) order by oi.created_at, oi.id)
        from public.order_items oi
        join public.menu_items mi on mi.id = oi.menu_item_id
        where oi.order_id = o.id), '[]'::jsonb))
  from public.orders o where o.id = p_order_id;
$$;

revoke execute on function public._order_snapshot(uuid) from public, anon, authenticated;


create or replace function public.edit_order(
  p_order_id uuid,
  p_items jsonb,
  -- orders.updated_at as the cashier's screen had it. If the order moved
  -- since (edited, added to, paid or voided on another device) the edit is
  -- refused instead of overwriting what the other device did.
  p_expected_updated_at timestamptz
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_order public.orders;
  v_inclusive boolean;
  v_tax_rate numeric(5,4);
  v_before jsonb;
  v_new jsonb;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  v_location_id := public.get_current_location_id();

  select * into v_order from public.orders
    where id = p_order_id and location_id = v_location_id
    for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status <> 'parked' or v_order.updated_at is distinct from p_expected_updated_at then
    raise exception 'order_changed';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An order cannot be left empty. Void it instead.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
             where coalesce((e->>'quantity')::int, 0) < 1) then
    raise exception 'Invalid quantity';
  end if;
  -- Every line sent by id must be one of this order's, and sent once.
  if (select count(e->>'order_item_id') from jsonb_array_elements(p_items) e)
     <> (select count(*) from public.order_items oi
         where oi.order_id = p_order_id
           and oi.id in (select (e->>'order_item_id')::uuid from jsonb_array_elements(p_items) e)) then
    raise exception 'Order line not found';
  end if;

  v_before := public._order_snapshot(p_order_id);

  select prices_include_tax into v_inclusive
    from public.location_settings where location_id = v_location_id;
  v_inclusive := coalesce(v_inclusive, true);
  v_tax_rate := coalesce(v_order.tax_rate, 0.13);

  delete from public.order_items oi
    where oi.order_id = p_order_id
      and not exists (select 1 from jsonb_array_elements(p_items) e
                      where (e->>'order_item_id')::uuid = oi.id);

  -- Kept lines: same arithmetic as _insert_priced_items, at the price and
  -- IVA rate the order was taken with.
  update public.order_items oi
    set quantity = k.qty,
        notes = k.notes,
        tax_amount = case when oi.quantity = k.qty then oi.tax_amount else k.tax end,
        total_price = case when oi.quantity = k.qty then oi.total_price
                           when v_inclusive then k.line_total
                           else k.line_total + k.tax end
    from (
      select x.*, case when v_inclusive
                    then round(x.line_total - x.line_total / (1 + v_tax_rate), 2)
                    else round(x.line_total * v_tax_rate, 2) end as tax
      from (
        select i.id, (e->>'quantity')::int as qty, nullif(trim(e->>'notes'), '') as notes,
               i.unit_price * (e->>'quantity')::int as line_total
        from jsonb_array_elements(p_items) e
        join public.order_items i on i.id = (e->>'order_item_id')::uuid
      ) x
    ) k
    where oi.id = k.id;

  select jsonb_agg(e) into v_new
    from jsonb_array_elements(p_items) e where e->>'order_item_id' is null;
  if v_new is not null then
    perform public._insert_priced_items(p_order_id, v_new, v_location_id, true, '[]'::jsonb);
  end if;

  -- _insert_priced_items only sees the new lines. Whatever this edit adds
  -- on top of what the order already had must also be available, counting
  -- the kept lines; correcting or removing is never blocked by stock.
  select mi.name into v_name
    from (select menu_item_id, sum(quantity) as qty
            from public.order_items where order_id = p_order_id group by menu_item_id) a
    join public.menu_items mi on mi.id = a.menu_item_id
    where a.qty > coalesce((
            select sum((b->>'quantity')::int) from jsonb_array_elements(v_before->'items') b
            where (b->>'menu_item_id')::uuid = a.menu_item_id), 0)
      and (not mi.is_available or not mi.is_active
           or (mi.track_inventory and mi.available_quantity < a.qty))
    limit 1;
  if v_name is not null then
    raise exception 'Not enough stock for %', v_name;
  end if;

  perform public._recompute_order_totals(p_order_id);

  insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
    values (p_order_id, v_location_id, 'edit', auth.uid(), null,
      jsonb_build_object('before', v_before, 'after', public._order_snapshot(p_order_id)));
end;
$$;

revoke execute on function public.edit_order(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.edit_order(uuid, jsonb, timestamptz) to authenticated;


-- ── Charging an order that was just edited on another device ──
-- The till quotes a total from what it last loaded. With edits, that total
-- can be stale at the moment of payment: the customer would pay one figure
-- and the sale would record another. The till now says which total it
-- quoted, before discount, servicio and tip, and a different one is
-- refused. Optional, so a device still on the previous version keeps
-- working. Dropped first because a new parameter would otherwise leave two
-- overloads and an ambiguous call.
drop function if exists public.complete_order_once(
  uuid, uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text
);

create or replace function public.complete_order_once(
  p_client_uuid uuid,
  p_order_id uuid,
  p_payment_method text,
  p_payment_reference text default null,
  p_tip_amount numeric default 0,
  p_amount_tendered numeric default null,
  p_customer_name text default null,
  p_customer_id text default null,
  p_customer_email text default null,
  p_discount_type text default null,
  p_discount_value numeric default 0,
  p_discount_reason text default null,
  p_discount_items jsonb default null,
  p_waive_service boolean default false,
  p_service_type text default null,
  p_expected_gross numeric default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_order public.orders;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_client_uuid is null then
    raise exception 'client_uuid is required';
  end if;

  select * into v_order from public.orders
    where id = p_order_id and location_id = public.get_current_location_id()
    for update;
  if v_order.status = 'completed' and v_order.payment_client_uuid = p_client_uuid then
    return;
  end if;
  if v_order.status = 'parked' and p_expected_gross is not null
     and v_order.subtotal + v_order.tax_amount <> round(p_expected_gross, 2) then
    raise exception 'order_changed';
  end if;

  perform public.complete_order(
    p_order_id, p_payment_method, p_payment_reference, p_tip_amount, p_amount_tendered,
    p_customer_name, p_customer_id, p_customer_email,
    p_discount_type, p_discount_value, p_discount_reason, p_discount_items,
    p_waive_service, p_service_type
  );
  update public.orders set payment_client_uuid = p_client_uuid where id = p_order_id;
end;
$function$;

revoke execute on function public.complete_order_once(
  uuid, uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text, numeric
) from public, anon;
grant execute on function public.complete_order_once(
  uuid, uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text, numeric
) to authenticated;

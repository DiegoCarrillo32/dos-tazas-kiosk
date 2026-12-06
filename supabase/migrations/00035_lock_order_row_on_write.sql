-- ============================================================
-- 00035: lock the order row before any write that depends on its status
--
-- Every order-mutating RPC read the order, checked its status, then
-- updated it -- with no row lock in between. Under READ COMMITTED two
-- concurrent calls both read 'parked' and both proceed:
--
--   * complete_order x2 (double-tap on a slow connection, or two
--     tablets on the same parked order): the second payment overwrites
--     the first and the stock decrement runs twice.
--   * void_order racing complete_order: void read 'parked', complete
--     commits, void's unconditional UPDATE then flips a PAID order to
--     'cancelled' -- the cash is in the drawer but the sale vanishes
--     from every report.
--   * append_to_order racing complete_order: items land on an order
--     that was already paid, and _recompute_order_totals rewrites its
--     totals.
--   * reverse_completed_order x2: stock restored twice.
--   * sync_offline_payment racing complete_order: same as the first.
--
-- Fix: `for update` on the read, so the second caller blocks until the
-- first commits and then sees the real status (and takes its existing
-- 'not parked' / 'already_paid' path). Nothing else changes: each body
-- below is the current definition (verified byte-identical to the live
-- database via md5(prosrc)) with only the lock added. Same signatures,
-- so `create or replace` keeps existing grants; they are restated below
-- anyway so this file reads on its own.
--
-- Sources: complete_order, sync_offline_payment  -> 00034
--          void_order                            -> 00013
--          append_to_order                       -> 00019
--          reverse_completed_order               -> 00032
-- ============================================================

-- ── 1. complete_order ──
create or replace function public.complete_order(
  p_order_id uuid,
  p_payment_method text,
  p_payment_reference text default null,
  p_tip_amount numeric default 0,
  p_amount_tendered numeric default null,
  p_customer_name text default null,
  p_customer_id text default null,
  p_customer_email text default null,
  p_discount_type text default null,      -- 'percent' | 'amount' | null
  p_discount_value numeric default 0,
  p_discount_reason text default null,
  -- [{"order_item_id": uuid, "quantity": int}] — null/absent means the
  -- discount is taken against the whole order, exactly as before.
  p_discount_items jsonb default null,
  -- Waive the servicio on this sale. No reason required -- it is a
  -- charge the shop chose to add, not money taken off the food.
  p_waive_service boolean default false,
  -- Correct the service type at the till ("ordered to go, then sat
  -- down"). null leaves orders.service_type as parked.
  p_service_type text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_order public.orders;
  v_shift_id uuid;
  v_subtotal numeric(10,2);
  v_tax numeric(10,2);
  v_gross numeric(10,2);
  v_reason text;
  v_scope jsonb;
  v_scope_items jsonb;
  v_base_gross numeric(10,2);
  v_base_tax numeric(10,2);
  v_math jsonb;
  v_discount numeric(10,2);
  v_total numeric(10,2);
  v_change numeric(10,2);
  v_service_type text;
  v_service_rate numeric(5,4);
  v_service_enabled boolean;
  v_service_gross numeric(10,2);
  v_service_tax numeric(10,2);
  v_waived boolean;
  v_svc jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  v_location_id := public.get_current_location_id();

  v_shift_id := public.current_shift_id();
  if v_shift_id is null then
    raise exception 'No shift is open. Open a shift before taking payment.';
  end if;

  select * into v_order
    from public.orders
    where id = p_order_id and location_id = v_location_id
    for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status <> 'parked' then
    raise exception 'Order is not parked (status: %)', v_order.status;
  end if;

  if p_payment_method not in ('card', 'cash', 'sinpe') then
    raise exception 'Invalid payment method';
  end if;
  if p_payment_method = 'sinpe' and coalesce(p_payment_reference, '') = '' then
    raise exception 'SINPE reference required';
  end if;

  v_subtotal := coalesce(nullif(v_order.subtotal, 0), v_order.total_amount, 0);
  v_tax := v_order.tax_amount;

  -- What the order is worth at list price, tax included, before any tip.
  v_gross := v_subtotal + v_tax;

  v_reason := nullif(trim(coalesce(p_discount_reason, '')), '');

  -- Resolve the targeted lines first: the base they add up to is what
  -- the discount is then taken on. Raises if a line is not part of this
  -- order, so a client cannot widen its own base.
  v_scope := public._resolve_discount_scope(p_order_id, p_discount_items, true, '[]'::jsonb);
  -- nullif against 'null'::jsonb, not a bare null check: with no scope the
  -- helper returns a JSON null here, and `jsonb 'null' is null` is false --
  -- which would store {"items": null} on every ordinary whole-order
  -- discount and make `discount_scope is not null` meaningless.
  v_scope_items := nullif(v_scope->'items', 'null'::jsonb);
  v_base_gross := (v_scope->>'base_gross')::numeric;
  v_base_tax   := (v_scope->>'base_tax')::numeric;

  -- Naming lines but keying nothing is a half-finished action, not a
  -- whole-order discount: refuse it rather than quietly widening the
  -- base to the entire tab.
  if v_scope_items is not null
     and (p_discount_type is null or coalesce(p_discount_value, 0) <= 0) then
    raise exception 'A discount value is required when specific items are selected';
  end if;

  -- _price_checkout raises on an invalid type/an over-100%/an
  -- over-base discount in strict mode; the "reason required" check
  -- below still runs after it, exactly as the original ordering did,
  -- and against the COMPUTED discount amount (not the raw input) —
  -- an input that rounds down to zero must not demand a reason.
  v_math := public._price_checkout(
    v_gross, v_tax,
    coalesce(v_base_gross, v_gross), coalesce(v_base_tax, v_tax),
    p_discount_type, p_discount_value, p_tip_amount, true, '[]'::jsonb
  );
  v_discount := (v_math->>'discount_amount')::numeric;
  v_subtotal := (v_math->>'subtotal')::numeric;
  v_tax      := (v_math->>'tax_amount')::numeric;
  v_total    := (v_math->>'total_amount')::numeric;

  if v_discount > 0 and v_reason is null then
    raise exception 'A reason is required to apply a discount';
  end if;

  -- A reason with no discount is just a stray note; drop it so the audit
  -- and the receipt do not claim a discount that was never given. The
  -- scope goes with it for the same reason.
  if v_discount = 0 then
    v_reason := null;
    v_scope_items := null;
  end if;

  -- -- Servicio --------------------------------------------------
  -- Taken on pre_tip_total -- the post-discount gross, tip excluded --
  -- so a comped coffee reduces it and a tip never compounds on top of
  -- it. Waived, takeaway, and "disabled for this shop" all arrive at
  -- _service_charge as rate 0.
  v_service_type := coalesce(
    nullif(trim(coalesce(p_service_type, '')), ''), v_order.service_type, 'takeaway');
  if v_service_type not in ('takeaway', 'table') then
    raise exception 'Invalid service type: %', v_service_type;
  end if;

  -- Waiving a takeaway order is a no-op, not a fact worth recording.
  v_waived := coalesce(p_waive_service, false) and v_service_type = 'table';

  if v_service_type is distinct from v_order.service_type then
    -- The type changed at the till, so the rate snapshotted at park
    -- time is for the wrong service. Re-snapshot from live settings.
    select coalesce(table_service_enabled, false), coalesce(table_service_rate, 0)
      into v_service_enabled, v_service_rate
      from public.location_settings where location_id = v_location_id;
    v_service_rate := case
      when v_service_type = 'table' and coalesce(v_service_enabled, false)
        then coalesce(v_service_rate, 0)
      else 0 end;
  else
    v_service_rate := case
      when v_service_type = 'table' then coalesce(v_order.service_charge_rate, 0)
      else 0 end;
  end if;
  if v_waived then v_service_rate := 0; end if;

  v_svc := public._service_charge(
    (v_math->>'pre_tip_total')::numeric, v_service_rate, coalesce(v_order.tax_rate, 0.13));
  v_service_gross := (v_svc->>'gross')::numeric;
  v_service_tax   := (v_svc->>'tax')::numeric;

  -- Folded into subtotal/tax rather than added as a fourth term, so
  -- total = subtotal + tax + tip still holds (00018:29-31).
  v_subtotal := v_subtotal + (v_svc->>'net')::numeric;
  v_tax      := v_tax + v_service_tax;
  v_total    := v_subtotal + v_tax + (v_math->>'tip_amount')::numeric;

  if p_payment_method = 'cash' then
    if p_amount_tendered is null then
      raise exception 'Amount tendered required for cash';
    end if;
    if p_amount_tendered < v_total then
      raise exception 'Amount tendered is less than the total due';
    end if;
    v_change := p_amount_tendered - v_total;
  end if;

  update public.orders
    set status = 'completed',
        shift_id = v_shift_id,
        payment_method = p_payment_method,
        payment_reference = p_payment_reference,
        tip_amount = (v_math->>'tip_amount')::numeric,
        subtotal = v_subtotal,
        tax_amount = v_tax,
        discount_amount = v_discount,
        discount_reason = v_reason,
        discount_scope = case
          when v_scope_items is null then null
          else jsonb_build_object(
                 'items', v_scope_items,
                 'base_gross', v_base_gross,
                 'base_tax', v_base_tax)
        end,
        service_type = v_service_type,
        service_charge_rate = v_service_rate,
        service_charge_amount = v_service_gross,
        service_charge_tax = v_service_tax,
        service_charge_waived = v_waived,
        total_amount = v_total,
        server_total_amount = v_total,
        amount_tendered = case when p_payment_method = 'cash' then p_amount_tendered else null end,
        change_due = v_change,
        customer_name = p_customer_name,
        customer_id = p_customer_id,
        customer_email = p_customer_email
    where id = p_order_id;

  if v_discount > 0 then
    insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
      values (
        p_order_id, v_location_id, 'discount', auth.uid(), v_reason,
        jsonb_build_object(
          'discount_type', p_discount_type,
          'discount_value', p_discount_value,
          'discount_amount', v_discount,
          'gross_before_discount', v_gross,
          -- A comp aimed at particular drinks is exactly the shrinkage
          -- pattern 00018's audit trail exists to catch, so record what
          -- was aimed at, not just how much came off.
          'discount_scope', v_scope_items,
          'discount_base_gross', v_base_gross,
          'total_charged', v_total
        )
      );
  end if;

  update public.menu_items mi
    set available_quantity = greatest(0, mi.available_quantity - oi.qty)
    from (
      select menu_item_id, sum(quantity) as qty
      from public.order_items
      where order_id = p_order_id
      group by menu_item_id
    ) oi
    where mi.id = oi.menu_item_id
      and mi.track_inventory = true;
end;
$$;


-- ── 2. sync_offline_payment ──
create or replace function public.sync_offline_payment(
  p_order_id uuid,
  p_client_uuid uuid,
  p_client_age_seconds numeric default 0,
  p_expected_shift_id uuid default null,
  p_payment jsonb default null,
  p_client_charge jsonb default null,
  p_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_location_id uuid;
  v_order public.orders;
  v_shift_id uuid;
  v_gross numeric(10,2);
  v_tax numeric(10,2);
  v_math jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_server_total numeric(10,2);
  v_client_total numeric(10,2);
  v_charged_gross numeric(10,2);
  v_tax_final numeric(10,2);
  v_subtotal_final numeric(10,2);
  v_total_final numeric(10,2);
  v_discrepancy numeric(10,2);
  v_tax_rate numeric(5,4);
  v_service_type text;
  v_service_rate numeric(5,4);
  v_service_enabled boolean;
  v_service_gross numeric(10,2);
  v_service_tax numeric(10,2);
  v_waived boolean;
  v_svc jsonb;
  v_gross_eff numeric(10,2);
  v_tax_eff numeric(10,2);
  v_reason text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_client_uuid is null then
    raise exception 'client_uuid is required';
  end if;
  if p_payment is null then
    raise exception 'Payment details are required';
  end if;

  v_location_id := public.get_current_location_id();

  -- Phase 4: same guard as sync_offline_order — see its header comment.
  if p_location_id is not null and p_location_id <> v_location_id then
    raise exception 'This queued sale belongs to another location. Switch back to it to send.'
      using errcode = 'P0001';
  end if;

  select * into v_order from public.orders
    where id = p_order_id and location_id = v_location_id
    for update;
  if not found then
    raise exception 'Order not found';
  end if;

  -- Our own replay.
  if v_order.client_uuid = p_client_uuid then
    return jsonb_build_object(
      'order_id', v_order.id, 'order_number', v_order.order_number, 'status', v_order.status,
      'replayed', true, 'total_amount', v_order.total_amount,
      'server_total_amount', v_order.server_total_amount,
      'discrepancy', coalesce(v_order.sync_discrepancy, 0),
      'warnings', coalesce(v_order.sync_warnings, '[]'::jsonb)
    );
  end if;

  -- Someone else already paid this order — offline, on another device.
  -- Money was genuinely taken twice in the real world; say so loudly
  -- rather than silently succeeding a second time.
  if v_order.status = 'completed' then
    return jsonb_build_object(
      'conflict', 'already_paid', 'order_id', v_order.id,
      'order_number', v_order.order_number, 'paid_total', v_order.total_amount
    );
  end if;
  if v_order.status <> 'parked' then
    return jsonb_build_object('conflict', 'not_parked', 'order_id', v_order.id, 'status', v_order.status);
  end if;

  v_shift_id := public.current_shift_id();
  if v_shift_id is null then
    v_warnings := v_warnings || jsonb_build_object('code', 'no_shift_at_sync');
  elsif p_expected_shift_id is not null and p_expected_shift_id <> v_shift_id then
    v_warnings := v_warnings || jsonb_build_object(
      'code', 'shift_changed', 'expected', p_expected_shift_id, 'actual', v_shift_id);
  end if;

  v_gross := coalesce(nullif(v_order.subtotal, 0), v_order.total_amount, 0) + v_order.tax_amount;
  v_tax := v_order.tax_amount;
  v_tax_rate := coalesce(v_order.tax_rate, 0.13);

  -- This order was parked on the server, so its own snapshot is the
  -- truth. Live settings are consulted only for an order parked before
  -- service_charge_rate existed, or when the till corrected the type.
  v_service_type := coalesce(
    nullif(trim(coalesce(p_payment->>'service_type', '')), ''),
    v_order.service_type,
    case when v_order.table_id is not null then 'table' else 'takeaway' end);
  if v_service_type not in ('takeaway', 'table') then
    v_warnings := v_warnings || jsonb_build_object(
      'code', 'invalid_service_type', 'value', p_payment->>'service_type');
    v_service_type := coalesce(v_order.service_type, 'takeaway');
  end if;

  if v_service_type is distinct from v_order.service_type
     or v_order.service_charge_rate is null then
    select coalesce(table_service_enabled, false), coalesce(table_service_rate, 0)
      into v_service_enabled, v_service_rate
      from public.location_settings where location_id = v_location_id;
    v_service_rate := case
      when v_service_type = 'table' and coalesce(v_service_enabled, false)
        then coalesce(v_service_rate, 0)
      else 0 end;
  else
    v_service_rate := case
      when v_service_type = 'table' then coalesce(v_order.service_charge_rate, 0)
      else 0 end;
  end if;

  v_reason := nullif(trim(coalesce(p_payment->>'discount_reason', '')), '');
  if coalesce((p_payment->>'discount_value')::numeric, 0) > 0
     and v_reason is null and (p_payment->>'discount_type') is not null then
    v_reason := '(offline: no reason recorded)';
    v_warnings := v_warnings || jsonb_build_object('code', 'discount_reason_missing');
  end if;

  if p_payment->>'payment_method' not in ('card', 'cash', 'sinpe') then
    raise exception 'Invalid payment method';
  end if;
  if p_payment->>'payment_method' = 'sinpe'
     and coalesce(p_payment->>'payment_reference', '') = '' then
    v_warnings := v_warnings || jsonb_build_object('code', 'sinpe_reference_missing');
  end if;

  v_math := public._price_checkout(
    v_gross, v_tax, p_payment->>'discount_type',
    (p_payment->>'discount_value')::numeric, (p_payment->>'tip_amount')::numeric,
    false, v_warnings
  );
  v_warnings := v_math->'warnings';

  -- -- Servicio ---------------------------------------------------
  -- Same arithmetic as complete_order, taken on the post-discount
  -- gross. Lenient like everything else in this function: the sale
  -- already happened, so a rate we cannot resolve becomes 0, never an
  -- exception.
  v_waived := coalesce((p_payment->>'waive_service')::boolean, false)
              and v_service_type = 'table';
  if v_waived then v_service_rate := 0; end if;

  v_svc := public._service_charge(
    (v_math->>'pre_tip_total')::numeric, v_service_rate, v_tax_rate);
  v_service_gross := (v_svc->>'gross')::numeric;
  v_service_tax   := (v_svc->>'tax')::numeric;

  v_server_total := (v_math->>'total_amount')::numeric + v_service_gross;
  v_client_total := coalesce((p_client_charge->>'totalAmount')::numeric, v_server_total);

  if p_payment->>'payment_method' = 'cash' then
    if (p_payment->>'amount_tendered') is null
       or (p_payment->>'amount_tendered')::numeric < v_client_total then
      v_warnings := v_warnings || jsonb_build_object(
        'code', 'tendered_short', 'tendered', p_payment->>'amount_tendered', 'total', v_client_total);
    end if;
  end if;

  -- The basis the charged gross is prorated against has to be the one
  -- the customer was actually quoted: post-discount AND servicio-
  -- inclusive. The old expression used v_gross/v_tax -- the PRE-discount
  -- list figures, with no servicio in them -- so with a servicio the
  -- ratio exceeded 1 and the recorded IVA corresponded to no real tax
  -- base at all. (It was already off on a discounted offline sale.)
  v_gross_eff := (v_math->>'pre_tip_total')::numeric + v_service_gross;
  v_tax_eff   := (v_math->>'tax_amount')::numeric + v_service_tax;

  if abs(v_server_total - v_client_total) >= 0.01 then
    v_charged_gross  := v_client_total - (v_math->>'tip_amount')::numeric;
    v_tax_final      := case when v_gross_eff > 0
                          then round(v_tax_eff * v_charged_gross / v_gross_eff, 2) else 0 end;
    v_subtotal_final := v_charged_gross - v_tax_final;
    v_total_final    := v_client_total;
    v_warnings := v_warnings || jsonb_build_object(
      'code', 'total_mismatch', 'server', v_server_total, 'client', v_client_total);
  else
    -- Folded, as in complete_order.
    v_subtotal_final := (v_math->>'subtotal')::numeric + (v_svc->>'net')::numeric;
    v_tax_final      := v_tax_eff;
    v_total_final    := v_server_total;
  end if;
  v_discrepancy := round(v_server_total - v_total_final, 2);

  update public.orders
    set status = 'completed',
        shift_id = v_shift_id,
        client_uuid = p_client_uuid,
        payment_method = p_payment->>'payment_method',
        payment_reference = p_payment->>'payment_reference',
        tip_amount = (v_math->>'tip_amount')::numeric,
        subtotal = v_subtotal_final,
        tax_amount = v_tax_final,
        discount_amount = (v_math->>'discount_amount')::numeric,
        discount_reason = case when (v_math->>'discount_amount')::numeric > 0 then v_reason else null end,
        service_type = v_service_type,
        service_charge_rate = v_service_rate,
        service_charge_amount = v_service_gross,
        service_charge_tax = v_service_tax,
        service_charge_waived = v_waived,
        total_amount = v_total_final,
        server_total_amount = v_server_total,
        sync_discrepancy = v_discrepancy,
        client_charge = p_client_charge,
        amount_tendered = case when p_payment->>'payment_method' = 'cash'
                            then (p_payment->>'amount_tendered')::numeric else null end,
        change_due = case when p_payment->>'payment_method' = 'cash'
                       then round(coalesce((p_payment->>'amount_tendered')::numeric, 0) - v_total_final, 2)
                       else null end,
        customer_name = p_payment->>'customer_name',
        customer_id = p_payment->>'customer_id',
        customer_email = p_payment->>'customer_email',
        synced_at = now(),
        sync_warnings = v_warnings
    where id = p_order_id;

  update public.menu_items mi
    set available_quantity = greatest(0, mi.available_quantity - oi.qty)
    from (
      select menu_item_id, sum(quantity) as qty
      from public.order_items where order_id = p_order_id group by menu_item_id
    ) oi
    where mi.id = oi.menu_item_id and mi.track_inventory = true;

  insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
    values (p_order_id, v_location_id, 'offline_sync', auth.uid(), v_reason,
      jsonb_build_object('client_charge', p_client_charge, 'server_total', v_server_total, 'warnings', v_warnings));

  if v_discrepancy <> 0 or jsonb_array_length(v_warnings) > 0 then
    insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
      values (p_order_id, v_location_id, 'sync_discrepancy', auth.uid(), null,
        jsonb_build_object(
          'server_total', v_server_total, 'charged_total', v_total_final,
          'discrepancy', v_discrepancy, 'warnings', v_warnings
        ));
  end if;

  return jsonb_build_object(
    'order_id', p_order_id, 'order_number', v_order.order_number, 'status', 'completed',
    'replayed', false, 'total_amount', v_total_final, 'server_total_amount', v_server_total,
    'discrepancy', v_discrepancy, 'warnings', v_warnings
  );
end;
$function$;


-- ── 3. void_order ──
create or replace function public.void_order(
  p_order_id uuid,
  p_reason text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_order public.orders;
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

  if v_order.status not in ('draft', 'parked') then
    raise exception 'Only unpaid orders can be voided (status: %). Use a refund instead.',
      v_order.status;
  end if;

  update public.orders set status = 'cancelled' where id = p_order_id;

  insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
    values (p_order_id, v_location_id, 'void', auth.uid(), nullif(p_reason, ''), to_jsonb(v_order));
end;
$$;


-- ── 4. append_to_order ──
create or replace function public.append_to_order(p_order_id uuid, items jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_location_id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  v_location_id := public.get_current_location_id();

  perform 1 from public.orders
    where id = p_order_id and location_id = v_location_id and status = 'parked'
    for update;
  if not found then
    raise exception 'Open order not found';
  end if;

  if items is null or jsonb_array_length(items) = 0 then
    raise exception 'No items to add';
  end if;

  perform public._insert_priced_items(p_order_id, items, v_location_id, true, '[]'::jsonb);
  perform public._recompute_order_totals(p_order_id);
end;
$$;


-- ── 5. reverse_completed_order ──
create or replace function public.reverse_completed_order(
  p_order_id uuid,
  p_reason text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_location_id uuid;
  v_order public.orders;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.is_admin() then
    raise exception 'Only an admin can refund a completed order';
  end if;

  v_location_id := public.get_current_location_id();

  select * into v_order from public.orders
    where id = p_order_id and location_id = v_location_id
    for update;
  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.status <> 'completed' then
    raise exception 'Only a completed order can be refunded (status: %)', v_order.status;
  end if;

  update public.orders
     set status = 'refunded',
         refunded_at = now(),
         refund_shift_id = public.current_shift_id()
   where id = p_order_id;

  -- Put the stock back that complete_order took out.
  update public.menu_items mi
    set available_quantity = mi.available_quantity + oi.qty
    from (
      select menu_item_id, sum(quantity) as qty
      from public.order_items
      where order_id = p_order_id
      group by menu_item_id
    ) oi
    where mi.id = oi.menu_item_id
      and mi.track_inventory = true;

  insert into public.order_audit (order_id, location_id, action, actor_id, reason, order_snapshot)
    values (p_order_id, v_location_id, 'refund', auth.uid(), nullif(p_reason, ''), to_jsonb(v_order));
end;
$$;


revoke execute on function public.complete_order(
  uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text
) from public, anon;
grant execute on function public.complete_order(
  uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text
) to authenticated;
revoke execute on function public.sync_offline_payment(uuid, uuid, numeric, uuid, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.sync_offline_payment(uuid, uuid, numeric, uuid, jsonb, jsonb, uuid) to authenticated;
revoke execute on function public.void_order(uuid, text) from public, anon;
grant execute on function public.void_order(uuid, text) to authenticated;
revoke execute on function public.append_to_order(uuid, jsonb) from public, anon;
grant execute on function public.append_to_order(uuid, jsonb) to authenticated;
revoke execute on function public.reverse_completed_order(uuid, text) from public, anon;
grant execute on function public.reverse_completed_order(uuid, text) to authenticated;

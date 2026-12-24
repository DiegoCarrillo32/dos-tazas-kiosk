-- ============================================================
-- Idempotency keys for ONLINE sales
--
-- The offline RPCs (00019) already refuse to record the same sale twice,
-- but the online ones did not carry a key. When the shop's connection
-- drops after the server committed and before the answer came back, the
-- device cannot tell "it landed" from "it never arrived", so it queues
-- the sale again:
--
--   * an order sent from the Floor was created a second time;
--   * a payment came back as `already_paid`, a conflict no retry could
--     ever clear, which blocks closing the shift on that device;
--   * an offline order whose creation had landed, paid before the retry,
--     was treated as an already-seen replay and its payment was dropped.
--
-- Now the device picks the key BEFORE the first attempt and reuses it for
-- the queued retry, so the second attempt finds the first one.
--
-- create_order and complete_order are untouched, so a device still
-- running the previous version keeps working.
-- ============================================================

-- orders.client_uuid stays the key the order was created with. The payment
-- gets its own, so paying an order never erases its creation key.
alter table public.orders add column if not exists payment_client_uuid uuid;

comment on column public.orders.payment_client_uuid is
  'Idempotency key of the payment (online or offline). client_uuid is the key of the creation.';


-- ── 1. create_order_once ──
create or replace function public.create_order_once(
  p_client_uuid uuid,
  items jsonb,
  p_table_id uuid default null,
  p_service_type text default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_order_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_client_uuid is null then
    raise exception 'client_uuid is required';
  end if;

  select id into v_order_id from public.orders
    where location_id = public.get_current_location_id() and client_uuid = p_client_uuid;
  if found then
    return v_order_id;
  end if;

  v_order_id := public.create_order(items, p_table_id, p_service_type);
  -- If the queued retry won the race, the unique index on
  -- (location_id, client_uuid) rolls this whole call back: one order.
  update public.orders set client_uuid = p_client_uuid where id = v_order_id;
  return v_order_id;
end;
$function$;

revoke execute on function public.create_order_once(uuid, jsonb, uuid, text) from public, anon;
grant execute on function public.create_order_once(uuid, jsonb, uuid, text) to authenticated;


-- ── 2. complete_order_once ──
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
  p_service_type text default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_client_uuid is null then
    raise exception 'client_uuid is required';
  end if;

  perform 1 from public.orders
    where id = p_order_id
      and location_id = public.get_current_location_id()
      and status = 'completed'
      and payment_client_uuid = p_client_uuid;
  if found then
    return;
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
  uuid, uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text
) from public, anon;
grant execute on function public.complete_order_once(
  uuid, uuid, text, text, numeric, numeric, text, text, text, text, numeric, text, jsonb, boolean, text
) to authenticated;


-- ── 3. sync_offline_payment — recognise a payment that already landed ──
-- Body from 00035; only the replay check and the key it stores change.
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

  -- Our own replay: this very payment already landed, either through this
  -- function or through complete_order_once. client_uuid alone is not
  -- enough — it is also the key the order was CREATED with, and an order
  -- that is still parked has not been paid by anyone.
  if v_order.status = 'completed'
     and (v_order.payment_client_uuid = p_client_uuid or v_order.client_uuid = p_client_uuid) then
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
        payment_client_uuid = p_client_uuid,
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

revoke execute on function public.sync_offline_payment(uuid, uuid, numeric, uuid, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.sync_offline_payment(uuid, uuid, numeric, uuid, jsonb, jsonb, uuid) to authenticated;

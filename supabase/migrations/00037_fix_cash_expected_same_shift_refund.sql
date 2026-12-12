-- ============================================================
-- 00037: expected cash counted a same-shift cash refund twice
--
-- A cash sale handed back in the shift it was rung up in was already
-- left out of cash_sales, and was then subtracted again as a refund.
-- Only refunds of sales from earlier shifts are subtracted now. The one
-- closed shift whose snapshot carried the double count is corrected.
-- (Applied to production on 2026-12-12.)
-- ============================================================

CREATE OR REPLACE FUNCTION public.shift_summary(p_shift_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_location_id uuid;
  v_shift public.shifts;
  v_sales jsonb;
  v_movements jsonb;
  v_expected numeric(10,2);
  v_cash_sales numeric(10,2);
  v_cash_refunds numeric(10,2);
  v_paid_in numeric(10,2);
  v_paid_out numeric(10,2);
  v_card_expected numeric(10,2);
  v_sinpe_expected numeric(10,2);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  v_location_id := public.get_current_location_id();

  select * into v_shift from public.shifts
    where id = coalesce(p_shift_id, public.current_shift_id())
      and location_id = v_location_id;
  if not found then
    return null;
  end if;

  with scoped as (
    select o.*,
           -- Rung up in this shift and not handed back during it.
           (o.shift_id = v_shift.id
            and (o.status = 'completed'
                 or (o.status = 'refunded' and o.refund_shift_id is distinct from v_shift.id))
           ) as sold_here,
           -- Paid back out of this shift's drawer.
           (o.status = 'refunded' and o.refund_shift_id = v_shift.id) as refunded_here,
           -- Rung up in this shift, whether or not it was later handed back.
           (o.shift_id = v_shift.id and o.status in ('completed', 'refunded')) as rung_here
    from public.orders o
    where o.shift_id = v_shift.id or o.refund_shift_id = v_shift.id
  )
  select
    coalesce(sum(total_amount) filter (where sold_here and payment_method = 'cash'), 0),
    -- Only refunds of sales rung up in an earlier shift: a sale handed back
    -- in the same shift is already left out of cash_sales, so subtracting
    -- it again would count it twice.
    coalesce(sum(total_amount) filter (where refunded_here and payment_method = 'cash'
                                       and shift_id is distinct from v_shift.id), 0),
    -- Non-cash expected: everything rung up here minus everything handed
    -- back here, so a sale refunded within the same shift nets to zero.
    coalesce(sum(total_amount) filter (where rung_here and payment_method = 'card'), 0)
      - coalesce(sum(total_amount) filter (where refunded_here and payment_method = 'card'), 0),
    coalesce(sum(total_amount) filter (where rung_here and payment_method = 'sinpe'), 0)
      - coalesce(sum(total_amount) filter (where refunded_here and payment_method = 'sinpe'), 0),
    jsonb_build_object(
      'order_count',   count(*) filter (where sold_here),
      'refund_count',  count(*) filter (where refunded_here),
      'void_count',    count(*) filter (where shift_id = v_shift.id and status = 'cancelled'),
      'gross_sales',   coalesce(sum(total_amount)    filter (where sold_here), 0),
      'net_sales',     coalesce(sum(subtotal)        filter (where sold_here), 0),
      'tax_amount',    coalesce(sum(tax_amount)      filter (where sold_here), 0),
      'tip_amount',    coalesce(sum(tip_amount)      filter (where sold_here), 0),
      -- The servicio is inside net_sales/tax_amount above (it is taxable
      -- revenue, not a tip), but the shop still needs to see it on its
      -- own line -- it is usually owed onward to staff.
      'service_charge', coalesce(sum(service_charge_amount) filter (where sold_here), 0),
      'discount_amount', coalesce(sum(discount_amount) filter (where sold_here), 0),
      'refund_total',  coalesce(sum(total_amount)    filter (where refunded_here), 0),
      'by_payment_method', coalesce((
        select jsonb_object_agg(pm, amt) from (
          select payment_method as pm, sum(total_amount) as amt
          from scoped
          where sold_here and payment_method is not null
          group by payment_method
        ) s
      ), '{}'::jsonb)
    )
  into v_cash_sales, v_cash_refunds, v_card_expected, v_sinpe_expected, v_sales
  from scoped;

  select
    coalesce(sum(amount) filter (where type = 'paid_in'), 0),
    coalesce(sum(amount) filter (where type = 'paid_out'), 0)
  into v_paid_in, v_paid_out
  from public.cash_movements where shift_id = v_shift.id;

  v_expected := v_shift.opening_float + v_cash_sales - v_cash_refunds + v_paid_in - v_paid_out;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', cm.id,
    'type', cm.type,
    'amount', cm.amount,
    'reason', cm.reason,
    'created_at', cm.created_at,
    'created_by_name', trim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, ''))
  ) order by cm.created_at), '[]'::jsonb)
  into v_movements
  from public.cash_movements cm
  left join public.user_profiles up on up.id = cm.created_by
  where cm.shift_id = v_shift.id;

  return jsonb_build_object(
    'shift_id',       v_shift.id,
    'status',         v_shift.status,
    'opened_at',      v_shift.opened_at,
    'closed_at',      v_shift.closed_at,
    'opened_by_name', (select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,''))
                         from public.user_profiles where id = v_shift.opened_by),
    'closed_by_name', (select trim(coalesce(first_name,'') || ' ' || coalesce(last_name,''))
                         from public.user_profiles where id = v_shift.closed_by),
    'opening_float',  v_shift.opening_float,
    'cash_sales',     v_cash_sales,
    'cash_refunds',   v_cash_refunds,
    'paid_in',        v_paid_in,
    'paid_out',       v_paid_out,
    -- For a closed shift, report the expected figures snapshotted at close
    -- rather than recomputing them, so a reprinted Z-report never drifts.
    'expected_cash',  coalesce(v_shift.expected_cash, v_expected),
    'counted_cash',   v_shift.counted_cash,
    'counted_breakdown', v_shift.counted_breakdown,
    'cash_variance',  v_shift.cash_variance,
    'expected_card',  coalesce(v_shift.expected_card, v_card_expected),
    'counted_card',   v_shift.counted_card,
    'card_variance',  v_shift.card_variance,
    'expected_sinpe', coalesce(v_shift.expected_sinpe, v_sinpe_expected),
    'counted_sinpe',  v_shift.counted_sinpe,
    'sinpe_variance', v_shift.sinpe_variance,
    'closing_note',   v_shift.closing_note,
    'movements',      v_movements,
    'sales',          v_sales
  );
end;
$function$;

-- Correct the one closed shift whose snapshot carried the double count.
update public.shifts s
   set expected_cash = s.expected_cash + x.amt,
       cash_variance = s.counted_cash - (s.expected_cash + x.amt)
  from (
    select o.shift_id, sum(o.total_amount) amt
      from public.orders o
     where o.status = 'refunded' and o.payment_method = 'cash'
       and o.refund_shift_id = o.shift_id
     group by o.shift_id
  ) x
 where s.id = x.shift_id and s.status = 'closed';

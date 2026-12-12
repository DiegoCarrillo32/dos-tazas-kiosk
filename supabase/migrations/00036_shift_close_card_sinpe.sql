-- ============================================================
-- 00036: card and SINPE totals on the shift close
--
-- Each close now snapshots what the POS expected for card and SINPE,
-- what staff entered from the card terminal batch and the bank, and the
-- difference, the same way it already does for cash. close_shift takes
-- two optional arguments, so a client that sends only cash still works.
-- Closed shifts get their expected card/SINPE filled in; counted stays
-- empty because nobody entered it at the time.
-- (Applied to production on 2026-12-12.)
-- ============================================================

alter table public.shifts
  add column if not exists expected_card  numeric(10,2),
  add column if not exists counted_card   numeric(10,2),
  add column if not exists card_variance  numeric(10,2),
  add column if not exists expected_sinpe numeric(10,2),
  add column if not exists counted_sinpe  numeric(10,2),
  add column if not exists sinpe_variance numeric(10,2);

comment on column public.shifts.expected_card  is 'Card total the POS expected at close (sales minus refunds paid back in this shift).';
comment on column public.shifts.counted_card   is 'Card total entered at close, from the card terminal batch report.';
comment on column public.shifts.expected_sinpe is 'SINPE total the POS expected at close (sales minus refunds paid back in this shift).';
comment on column public.shifts.counted_sinpe  is 'SINPE total entered at close, from the bank account.';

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
    coalesce(sum(total_amount) filter (where refunded_here and payment_method = 'cash'), 0),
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

drop function if exists public.close_shift(numeric, jsonb, text);

CREATE FUNCTION public.close_shift(
  p_counted_cash numeric,
  p_counted_breakdown jsonb DEFAULT NULL::jsonb,
  p_note text DEFAULT NULL::text,
  p_counted_card numeric DEFAULT NULL::numeric,
  p_counted_sinpe numeric DEFAULT NULL::numeric
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_location_id uuid;
  v_shift_id uuid;
  v_expected numeric(10,2);
  v_counted numeric(10,2);
  v_expected_card numeric(10,2);
  v_counted_card numeric(10,2);
  v_expected_sinpe numeric(10,2);
  v_counted_sinpe numeric(10,2);
  v_summary jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if p_counted_cash is null or p_counted_cash < 0 then
    raise exception 'Counted cash is required and cannot be negative';
  end if;
  if p_counted_card < 0 then
    raise exception 'Counted card total cannot be negative';
  end if;
  if p_counted_sinpe < 0 then
    raise exception 'Counted SINPE total cannot be negative';
  end if;

  v_location_id := public.get_current_location_id();
  v_shift_id := public.current_shift_id();
  if v_shift_id is null then
    raise exception 'No shift is open';
  end if;

  v_summary := public.shift_summary(v_shift_id);
  v_expected := (v_summary->>'expected_cash')::numeric;
  v_counted := round(p_counted_cash);
  v_expected_card := (v_summary->>'expected_card')::numeric;
  v_counted_card := round(p_counted_card);
  v_expected_sinpe := (v_summary->>'expected_sinpe')::numeric;
  v_counted_sinpe := round(p_counted_sinpe);

  update public.shifts
    set status = 'closed',
        closed_at = now(),
        closed_by = auth.uid(),
        expected_cash = v_expected,
        counted_cash = v_counted,
        counted_breakdown = p_counted_breakdown,
        cash_variance = v_counted - v_expected,
        expected_card = v_expected_card,
        counted_card = v_counted_card,
        card_variance = v_counted_card - v_expected_card,
        expected_sinpe = v_expected_sinpe,
        counted_sinpe = v_counted_sinpe,
        sinpe_variance = v_counted_sinpe - v_expected_sinpe,
        closing_note = nullif(trim(coalesce(p_note, '')), '')
    where id = v_shift_id;

  return public.shift_summary(v_shift_id);
end;
$function$;

revoke all on function public.close_shift(numeric, jsonb, text, numeric, numeric) from public, anon;
grant execute on function public.close_shift(numeric, jsonb, text, numeric, numeric) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.recent_shifts(p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_location_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  v_location_id := public.get_current_location_id();

  return coalesce((
    select jsonb_agg(row order by (row->>'opened_at') desc)
    from (
      select jsonb_build_object(
        'id', s.id,
        'status', s.status,
        'opened_at', s.opened_at,
        'closed_at', s.closed_at,
        'opening_float', s.opening_float,
        'expected_cash', s.expected_cash,
        'counted_cash', s.counted_cash,
        'cash_variance', s.cash_variance,
        'expected_card', s.expected_card,
        'counted_card', s.counted_card,
        'card_variance', s.card_variance,
        'expected_sinpe', s.expected_sinpe,
        'counted_sinpe', s.counted_sinpe,
        'sinpe_variance', s.sinpe_variance,
        'closing_note', s.closing_note,
        'opened_by_name', nullif(trim(coalesce(ob.first_name,'') || ' ' || coalesce(ob.last_name,'')), ''),
        'closed_by_name', nullif(trim(coalesce(cb.first_name,'') || ' ' || coalesce(cb.last_name,'')), ''),
        'gross_sales', coalesce((
          select sum(o.total_amount) from public.orders o
          where o.shift_id = s.id
            and (o.status = 'completed'
                 or (o.status = 'refunded' and o.refund_shift_id is distinct from s.id))), 0),
        'order_count', coalesce((
          select count(*) from public.orders o
          where o.shift_id = s.id
            and (o.status = 'completed'
                 or (o.status = 'refunded' and o.refund_shift_id is distinct from s.id))), 0),
        'refund_total', coalesce((
          select sum(o.total_amount) from public.orders o
          where o.refund_shift_id = s.id and o.status = 'refunded'), 0)
      ) as row
      from public.shifts s
      left join public.user_profiles ob on ob.id = s.opened_by
      left join public.user_profiles cb on cb.id = s.closed_by
      where s.location_id = v_location_id
      order by s.opened_at desc
      limit greatest(1, least(coalesce(p_limit, 30), 200))
    ) t
  ), '[]'::jsonb);
end;
$function$;

-- Fill in what the POS expected for card and SINPE on shifts already closed.
-- Counted amounts stay empty: nobody entered them at the time.
update public.shifts s
   set expected_card = x.exp_card,
       expected_sinpe = x.exp_sinpe
  from (
    select s2.id,
      coalesce((select sum(o.total_amount) from public.orders o
                 where o.shift_id = s2.id and o.status in ('completed','refunded') and o.payment_method = 'card'), 0)
      - coalesce((select sum(o.total_amount) from public.orders o
                 where o.refund_shift_id = s2.id and o.status = 'refunded' and o.payment_method = 'card'), 0) as exp_card,
      coalesce((select sum(o.total_amount) from public.orders o
                 where o.shift_id = s2.id and o.status in ('completed','refunded') and o.payment_method = 'sinpe'), 0)
      - coalesce((select sum(o.total_amount) from public.orders o
                 where o.refund_shift_id = s2.id and o.status = 'refunded' and o.payment_method = 'sinpe'), 0) as exp_sinpe
    from public.shifts s2
    where s2.status = 'closed'
  ) x
 where s.id = x.id and s.status = 'closed' and s.expected_card is null and s.expected_sinpe is null;

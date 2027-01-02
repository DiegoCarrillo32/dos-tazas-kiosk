"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Loader2, Receipt } from "lucide-react";
import type { Order } from "@/lib/types";
import {
  useCompleteOrder,
  useVoidOrder,
  useLocationSettings,
  useOrdersRealtime,
  useCurrentShift,
} from "@/lib/hooks";
import { Button } from "@/components/ui/Button";
import { useToast, useConfirm } from "@/components/ui/Feedback";
import { Receipt as ReceiptView } from "@/components/Receipt";
import { OpenShiftDialog, CloseShiftDialog } from "@/components/ShiftDialogs";
import { useT } from "@/lib/i18n/LanguageContext";
import {
  priceCheckout,
  changeDue as computeChangeDue,
  toClientCharge,
  discountBase,
  selectionToRpcItems,
} from "@/lib/pricing";
import { cn, normalizeText } from "@/lib/utils";
import { peekCheckoutHandoff, setCheckoutHandoff } from "@/lib/checkoutHandoff";
import { useConnectionStatus } from "@/lib/offline/useConnectionStatus";
import { useMergedParkedOrders, type QueueOrder } from "@/lib/offline/useMergedParkedOrders";
import { useOutbox } from "@/lib/offline/useOutbox";
import { attachPayment, discardLocalEntry, enqueuePaymentForServerOrder } from "@/lib/offline/outbox";
import { isNetworkError } from "@/lib/offline/sync";
import { isOrderChangedError } from "@/lib/queries";
import type { OfflineOrderSnapshot, OfflinePaymentPayload } from "@/lib/offline/types";
import { useCheckoutState } from "./_hooks/useCheckoutState";
import FloorView from "../floor/FloorView";
import { ShiftBanner } from "./_components/ShiftBanner";
import { OrderQueue } from "./_components/OrderQueue";
import { CheckoutSummary } from "./_components/CheckoutSummary";
import { DiscountSection } from "./_components/DiscountSection";
import { ServiceSection } from "./_components/ServiceSection";
import { TipSection } from "./_components/TipSection";
import { PaymentSection } from "./_components/PaymentSection";
import { InvoiceSection } from "./_components/InvoiceSection";
import { VoidDialog } from "./_components/VoidDialog";

export default function CounterView() {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { orders, isLoading, isError, refetch, isRefetching, pendingCount, failedCount } = useMergedParkedOrders();
  const { data: settings } = useLocationSettings();
  const { data: shift } = useCurrentShift();
  const live = useOrdersRealtime();
  const conn = useConnectionStatus();
  const completeOrderMut = useCompleteOrder();
  const voidOrderMut = useVoidOrder();
  const { entries: outboxEntries } = useOutbox();
  // A queued (not yet synced) shift-open — see OpenShiftDialog. Treated as
  // "a shift is opening" so checkout isn't blocked for the entire outage:
  // sync_offline_order/sync_offline_payment resolve the real shift_id
  // server-side once this drains, and the outbox's strict FIFO order
  // guarantees it drains before any sale queued behind it.
  const shiftOpening = outboxEntries.some(
    (e) => e.kind === "open_shift" && (e.status === "pending" || e.status === "inflight")
  );

  // Set when the Floor's "Charge" opened this screen: that order starts
  // selected, and closing its receipt goes back for the next customer.
  const [handoff] = useState(peekCheckoutHandoff);
  useEffect(() => setCheckoutHandoff(null), []);

  const checkout = useCheckoutState(handoff?.serviceType);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(handoff?.orderId ?? null);
  const [showVoid, setShowVoid] = useState(false);
  // The order as it was when "Edit" was tapped: its updated_at is what tells
  // the server whether another device touched it meanwhile.
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [receiptProvisional, setReceiptProvisional] = useState<{ offlineRef: string } | null>(null);
  const [isQueueingPayment, setIsQueueingPayment] = useState(false);

  // Shift open/close is a till action, so staff drive it from here rather
  // than the admin-only Cash Drawer page.
  const [showOpenShift, setShowOpenShift] = useState(false);
  const [showCloseShift, setShowCloseShift] = useState(false);

  // "Who ordered the latte?" and "what's on Mesa 2?" are the questions
  // actually asked at the counter, so the search covers the table and the
  // item names too — not just the order number and uuid it used to.
  const filteredOrders = orders.filter((o) => {
    const raw = searchQuery.trim();
    if (!raw) return true;
    const q = normalizeText(raw);
    const orderNumberMatch =
      o.order_number != null &&
      (String(o.order_number).includes(q) || `#${o.order_number}`.includes(q));
    if (orderNumberMatch || o.id.toLowerCase().includes(q)) return true;
    if (o.table?.name && normalizeText(o.table.name).includes(q)) return true;
    return (o.order_items ?? []).some((i) =>
      i.menu_item?.name ? normalizeText(i.menu_item.name).includes(q) : false
    );
  });

  const currentSelected = selectedOrderId
    ? orders.find((o) => o.id === selectedOrderId) ?? null
    : null;
  // The Floor gets here before the refreshed list does.
  const isOpeningOrder = !currentSelected && !!handoff && selectedOrderId === handoff.orderId && isRefetching;
  const showDetail = !!currentSelected || isOpeningOrder;

  // Read subtotal/tax straight from the order — no `|| total_amount`
  // fallback. That fallback meant a legitimately-zero subtotal (a fully
  // comped or free item) silently substituted the GROSS total_amount,
  // which grossBeforeDiscount below then re-added IVA on top of, double
  // counting tax on the checkout screen.
  const subtotal = Number(currentSelected?.subtotal ?? 0);
  const taxAmount = Number(currentSelected?.tax_amount ?? 0);
  // `||`, not `??`: a local order's projection carries tax_rate 0
  // (lib/offline/useMergedParkedOrders.ts), which `??` would happily
  // accept. That used to only mislabel the IVA line; now it would also
  // split the servicio's IVA against a 0% rate and disagree with the
  // server on every offline table sale.
  const taxRate = Number(currentSelected?.tax_rate) || Number(settings?.tax_rate) || 0.13;
  const taxRatePct = Math.round(taxRate * 100);
  const currency = settings?.currency ?? "CRC";
  const currencySymbol = currency === "CRC" ? "₡" : "$";
  const tipEnabled = settings?.tip_enabled ?? false;
  const tipAmount = Math.max(0, parseFloat(checkout.tip) || 0);

  // The math below mirrors complete_order's arithmetic exactly (see
  // lib/pricing.ts for the shared implementation and the SQL line
  // references) — the server is what actually charges, so any drift here
  // would quote the customer a total the till never takes.
  const discountInput = Math.max(0, parseFloat(checkout.discountValue) || 0);
  const grossBeforeDiscount = subtotal + taxAmount;

  // A discount can be aimed at named lines — a redeemed loyalty club
  // coffee comes off that drink, not off the whole tab, so the IVA on
  // everything else stays where it is. An order that hasn't reached the
  // server yet has no line ids to aim at, so the picker is unavailable
  // there and the scope falls back to the whole order. Losing the
  // connection must NOT do that: a 100% off one coffee would turn into
  // 100% off the tab (see buildOfflinePayment).
  const orderLines = currentSelected?.order_items ?? [];
  const itemPickerDisabled = !!currentSelected?.__local;
  const scope = itemPickerDisabled ? "order" : checkout.discountScope;
  const base =
    scope === "items"
      ? discountBase(orderLines, checkout.discountItems)
      : { gross: grossBeforeDiscount, tax: taxAmount, unitCount: 0, lineCount: 0 };

  // The order's own snapshot is what the server will use, but a local
  // order has none yet (and a type corrected here re-snapshots server
  // side), so fall back to live settings in both cases.
  const serviceEnabled = settings?.table_service_enabled ?? false;
  const settingsServiceRate = Number(settings?.table_service_rate) || 0;
  const snapshotServiceRate = Number(currentSelected?.service_charge_rate) || 0;
  const serviceRate =
    !serviceEnabled || checkout.waiveService || checkout.serviceType !== "table"
      ? 0
      : checkout.serviceType !== currentSelected?.service_type || snapshotServiceRate === 0
        ? settingsServiceRate
        : snapshotServiceRate;
  const serviceRatePct = Math.round(serviceRate * 1000) / 10;

  const math = priceCheckout({
    gross: grossBeforeDiscount,
    tax: taxAmount,
    baseGross: base.gross,
    baseTax: base.tax,
    discountType: checkout.discountType,
    discountValue: discountInput,
    tip: tipAmount,
    serviceRate,
    taxRate,
  });
  const {
    discountAmount,
    subtotal: netDue,
    taxAmount: taxDue,
    // Deliberately the PRE-servicio figure: the tip chips offer a
    // percentage of the food, not of the food plus a service charge.
    preTipTotal,
    serviceChargeAmount,
    totalAmount: totalDue,
    discountExceedsGross: discountExceedsTotal,
  } = math;
  const discountReasonMissing = discountAmount > 0 && !checkout.discountReason.trim();
  // Naming no lines while keying a value is a half-finished action, and
  // complete_order refuses it too — block it here rather than letting the
  // cashier discover it at the moment of payment.
  const discountNoItemsSelected = scope === "items" && discountInput > 0 && base.lineCount === 0;
  const tenderedAmount = parseFloat(checkout.tendered) || 0;
  const changeDue = computeChangeDue(totalDue, tenderedAmount);

  // complete_order refuses payment outside an open shift, so without the
  // `shift` guard the cashier taps Complete and gets a raw, untranslated
  // Postgres error. The banner above already offers the one-tap fix.
  // A queued-but-not-yet-synced shift open (shiftOpening) counts too —
  // otherwise a connection dropped before the first "Open Shift" tap of
  // the day is a total dead end for offline selling.
  // A __payPending order already has a queued payment (another device, or
  // this one before reconnecting) — paying it again would double-charge.
  const canCompleteCheckout =
    (!!shift || shiftOpening) &&
    !!checkout.paymentMethod &&
    !discountExceedsTotal &&
    !discountReasonMissing &&
    !discountNoItemsSelected &&
    !currentSelected?.__payPending &&
    !(checkout.paymentMethod === "cash" && tenderedAmount < totalDue);

  function buildOfflinePayment(): OfflinePaymentPayload {
    return {
      payment_method: checkout.paymentMethod as NonNullable<typeof checkout.paymentMethod>,
      payment_reference: checkout.paymentMethod === "sinpe" ? checkout.sinpeRef : null,
      tip_amount: tipAmount,
      amount_tendered: checkout.paymentMethod === "cash" ? tenderedAmount : null,
      customer_name: checkout.needsInvoice ? checkout.invoiceName : null,
      customer_id: checkout.needsInvoice ? checkout.invoiceId : null,
      customer_email: checkout.needsInvoice ? checkout.invoiceEmail : null,
      // Send what was keyed, not the computed figure — the same reasoning
      // as the online path below: the server derives the amount itself.
      // Except on named lines: the offline payment has no way to carry
      // them, so it goes over as the amount those lines came to.
      discount_type: discountAmount > 0 ? (scope === "items" ? "amount" : checkout.discountType) : null,
      discount_value:
        discountAmount > 0
          ? scope === "items"
            ? discountAmount
            : checkout.discountType === "percent"
            ? Math.min(discountInput, 100)
            : discountInput
          : 0,
      discount_reason: discountAmount > 0 ? checkout.discountReason.trim() : null,
      // Without these the queued sale charges a servicio the cashier
      // waived, or misses one they added by correcting the type.
      waive_service: checkout.waiveService,
      service_type: checkout.serviceType,
    };
  }

  function buildSnapshotFromOrder(order: QueueOrder): OfflineOrderSnapshot {
    return {
      offlineRef: "", // overwritten by enqueuePaymentForServerOrder with this entry's own ref
      tableName: order.table?.name ?? null,
      serviceType: checkout.serviceType,
      itemCount: (order.order_items ?? []).reduce((s, i) => s + i.quantity, 0),
      lines: (order.order_items ?? []).map((i) => ({
        name: i.menu_item?.name ?? "Item",
        quantity: i.quantity,
        modifiers: (i.modifiers ?? []).map((m) => m.name),
        total: Number(i.total_price),
      })),
      totalAmount: Number(order.total_amount),
      currency,
    };
  }

  /**
   * Shared by all three "can't reach the server right now" cases below —
   * a not-yet-synced local order (attachPayment promotes its outbox entry
   * in place), a real server order with no connection, and a real server
   * order whose online attempt just failed on a network error. Each used
   * to hand-roll this same build-payment/queue/reset sequence.
   */
  async function queueOfflinePayment(order: QueueOrder, completed: Order, clientUuid?: string) {
    const payment = buildOfflinePayment();
    const clientCharge = toClientCharge(math, checkout.paymentMethod === "cash" ? tenderedAmount : null);
    setIsQueueingPayment(true);
    try {
      if (order.__local) {
        const updated = await attachPayment(order.__local.entryId, payment, clientCharge, shift?.shift_id ?? null);
        if (!updated) {
          toast(t("counter.alertFailedComplete"));
          return;
        }
        checkout.resetAll();
        setSelectedOrderId(null);
        setReceiptOrder(completed);
        setReceiptProvisional({ offlineRef: updated.offlineRef });
        return;
      }

      const snapshot = buildSnapshotFromOrder(order);
      const entry = await enqueuePaymentForServerOrder(order.id, payment, clientCharge, snapshot, shift?.shift_id ?? null, clientUuid);
      checkout.resetAll();
      setSelectedOrderId(null);
      setReceiptOrder(completed);
      setReceiptProvisional({ offlineRef: entry.offlineRef });
    } finally {
      setIsQueueingPayment(false);
    }
  }

  const handleCompleteOrder = () => {
    if (!currentSelected || !checkout.paymentMethod) return;
    if (checkout.paymentMethod === "sinpe" && !checkout.sinpeRef) {
      toast(t("counter.alertSinpeRef"));
      return;
    }
    if (checkout.paymentMethod === "cash" && tenderedAmount < totalDue) {
      toast(t("counter.alertInsufficientTendered"));
      return;
    }
    if (checkout.needsInvoice && (!checkout.invoiceName || !checkout.invoiceId || !checkout.invoiceEmail)) {
      toast(t("counter.alertInvoiceRequired"));
      return;
    }
    if (discountExceedsTotal) {
      toast(t("counter.alertDiscountTooLarge"));
      return;
    }
    if (discountReasonMissing) {
      toast(t("counter.alertDiscountReason"));
      return;
    }
    if (discountNoItemsSelected) {
      toast(t("counter.alertDiscountNoItems"));
      return;
    }
    if (currentSelected.__payPending) return; // button is disabled; belt & braces

    const completed: Order = {
      ...currentSelected,
      status: "completed",
      payment_method: checkout.paymentMethod,
      payment_reference: checkout.paymentMethod === "sinpe" ? checkout.sinpeRef : null,
      subtotal: netDue,
      tax_amount: taxDue,
      discount_amount: discountAmount,
      discount_reason: discountAmount > 0 ? checkout.discountReason.trim() : null,
      // Mirrors the snapshot complete_order is about to store, so the
      // receipt shown a moment from now names the comped drinks.
      discount_scope:
        discountAmount > 0 && scope === "items"
          ? {
              items: selectionToRpcItems(orderLines, checkout.discountItems),
              base_gross: base.gross,
              base_tax: base.tax,
            }
          : null,
      tip_amount: tipAmount,
      service_type: checkout.serviceType,
      service_charge_rate: serviceRate,
      service_charge_amount: serviceChargeAmount,
      service_charge_tax: math.serviceChargeTax,
      service_charge_waived: checkout.waiveService && checkout.serviceType === "table",
      total_amount: totalDue,
      amount_tendered: checkout.paymentMethod === "cash" ? tenderedAmount : null,
      change_due: checkout.paymentMethod === "cash" ? changeDue : null,
      customer_name: checkout.needsInvoice ? checkout.invoiceName : null,
      customer_id: checkout.needsInvoice ? checkout.invoiceId : null,
      customer_email: checkout.needsInvoice ? checkout.invoiceEmail : null,
    };

    // A not-yet-synced local order (parked while offline): promote its
    // existing outbox entry in place rather than queuing a second one —
    // same client_uuid, so it's still exactly one eventual server order.
    if (currentSelected.__local) {
      void queueOfflinePayment(currentSelected, completed);
      return;
    }

    // A real server order, but there's no connection right now — queue
    // the payment rather than blocking the sale.
    if (conn === "offline") {
      void queueOfflinePayment(currentSelected, completed);
      return;
    }

    // Picked before the first attempt, so a payment that landed with its
    // answer lost is recognised when the queue sends it again. mutateAsync
    // because mutate's callbacks are dropped if the cashier leaves the page.
    const clientUuid = crypto.randomUUID();
    completeOrderMut
      .mutateAsync({
        clientUuid,
        orderId: currentSelected.id,
        paymentMethod: checkout.paymentMethod,
        paymentReference: checkout.paymentMethod === "sinpe" ? checkout.sinpeRef : null,
        tipAmount,
        amountTendered: checkout.paymentMethod === "cash" ? tenderedAmount : null,
        customerName: checkout.needsInvoice ? checkout.invoiceName : null,
        customerId: checkout.needsInvoice ? checkout.invoiceId : null,
        customerEmail: checkout.needsInvoice ? checkout.invoiceEmail : null,
        // Send what was keyed, not the computed figure — the server derives
        // the amount itself and rejects a discount with no reason.
        discountType: discountAmount > 0 ? checkout.discountType : null,
        // Capped the same way the displayed figure is, so a fat-fingered
        // "150%" charges what the screen quoted instead of erroring out.
        discountValue:
          discountAmount > 0
            ? checkout.discountType === "percent"
              ? Math.min(discountInput, 100)
              : discountInput
            : 0,
        discountReason: discountAmount > 0 ? checkout.discountReason.trim() : null,
        // Line ids only — the server reads their stored prices itself and
        // refuses any id that isn't part of this order.
        discountItems:
          discountAmount > 0 && scope === "items"
            ? selectionToRpcItems(orderLines, checkout.discountItems)
            : null,
        // Intent, not an amount — the server holds the rate, exactly as
        // it holds the discount arithmetic.
        waiveServiceCharge: checkout.waiveService,
        serviceType: checkout.serviceType,
        expectedGross: grossBeforeDiscount,
      })
      .then(
        () => {
          checkout.resetAll();
          setSelectedOrderId(null);
          setReceiptOrder(completed);
          setReceiptProvisional(null);
        },
        (err: unknown) => {
          // navigator.onLine said "online" but the request itself couldn't
          // reach Supabase — queue the payment instead of losing it.
          if (isNetworkError(err)) {
            void queueOfflinePayment(currentSelected, completed, clientUuid);
            return;
          }
          if (isOrderChangedError(err)) {
            void refetch();
            toast(t("counter.alertOrderChanged"));
            return;
          }
          toast(err instanceof Error ? err.message : t("counter.alertFailedComplete"));
        }
      );
  };

  const handleVoidOrder = async () => {
    if (!currentSelected) return;

    // Nothing was ever sent for a purely local order — discard, don't void.
    if (currentSelected.__local) {
      if (!(await confirmDialog(t("offline.confirmDiscardLocal")))) return;
      discardLocalEntry(currentSelected.__local.entryId).then(() => {
        checkout.resetAll();
        setSelectedOrderId(null);
      });
      return;
    }
    if (conn === "offline") {
      toast(t("offline.needsConnection"));
      return;
    }

    setShowVoid(true);
  };

  const confirmVoid = (orderId: string, reason: string) => {
    voidOrderMut.mutate(
      { orderId, reason: reason || null },
      {
        onSuccess: () => {
          checkout.resetAll();
          setSelectedOrderId(null);
          setShowVoid(false);
        },
        onError: () => toast(t("counter.alertFailedVoid")),
      }
    );
  };

  const handleEditOrder = () => {
    if (!currentSelected) return;
    // An order still in this device's queue has no server copy to edit, and
    // changing the queued one could be lost: its first attempt may already
    // have landed (see createOrder's clientUuid).
    if (currentSelected.__local || conn === "offline") {
      toast(t("floor.editNeedsConnection"));
      return;
    }
    setEditingOrder(currentSelected);
  };

  if (editingOrder) {
    return (
      <FloorView
        editOrder={editingOrder}
        onClose={(saved) => {
          setEditingOrder(null);
          // The cash received, tip and discount were keyed against the old order.
          if (saved) checkout.selectOrder(editingOrder.service_type);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col h-full">
      <ShiftBanner
        shift={shift}
        shiftOpening={shiftOpening}
        onOpenShift={() => setShowOpenShift(true)}
        onCloseShift={() => setShowCloseShift(true)}
      />

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {receiptOrder && (
          <ReceiptView
            order={receiptOrder}
            settings={settings ?? null}
            onClose={() => {
              setReceiptOrder(null);
              setReceiptProvisional(null);
              if (receiptOrder.id === handoff?.orderId) router.push("/pos/floor");
            }}
            provisional={receiptProvisional ?? undefined}
          />
        )}

        {showVoid && currentSelected && (
          <VoidDialog
            orderLabel={String(currentSelected.order_number ?? currentSelected.id.slice(0, 8))}
            isLoading={voidOrderMut.isPending}
            onConfirm={(reason) => confirmVoid(currentSelected.id, reason)}
            onClose={() => setShowVoid(false)}
          />
        )}

        {showOpenShift && <OpenShiftDialog onClose={() => setShowOpenShift(false)} />}
        {/* Not gated on `shift`: closing it nulls the query, and the dialog
            must stay mounted to reveal the blind count's result. */}
        {showCloseShift && <CloseShiftDialog onClose={() => setShowCloseShift(false)} />}

        <OrderQueue
          orders={orders}
          filteredOrders={filteredOrders}
          isLoading={isLoading}
          isError={isError}
          isRefetching={isRefetching}
          refetch={refetch}
          live={live}
          pendingCount={pendingCount}
          failedCount={failedCount}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedOrderId={currentSelected?.id ?? null}
          onSelectOrder={(order) => {
            setSelectedOrderId(order.id);
            checkout.selectOrder(order.service_type ?? "takeaway");
          }}
          currency={currency}
          hiddenOnPhone={showDetail}
        />

        {/* Right: Checkout */}
        <div
          className={cn(
            "flex-1 min-w-0 min-h-0 flex-col bg-background overflow-hidden",
            showDetail ? "flex" : "hidden md:flex"
          )}
        >
          {isOpeningOrder ? (
            <div className="flex-1 flex items-center justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-expresso/40" />
            </div>
          ) : !currentSelected ? (
            <div className="flex-1 flex flex-col items-center justify-center text-expresso/40">
              <Receipt className="w-16 h-16 mb-4 opacity-20" />
              <h3 className="text-lg font-medium text-expresso/70">{t("counter.selectOrder")}</h3>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <button
                type="button"
                onClick={() => setSelectedOrderId(null)}
                className="md:hidden shrink-0 min-h-[44px] px-4 flex items-center gap-2 text-sm font-medium text-expresso/70 border-b border-warm-roast/10 bg-card"
              >
                <ArrowLeft className="w-4 h-4" />
                {t("counter.parkedOrders")} ({orders.length})
              </button>
              <div className="flex-1 overflow-y-auto p-4 md:p-5 lg:p-6 space-y-5">
                <CheckoutSummary
                  order={currentSelected}
                  onEdit={
                    currentSelected.__payPending || completeOrderMut.isPending || voidOrderMut.isPending || isQueueingPayment
                      ? undefined
                      : handleEditOrder
                  }
                  totalDue={totalDue}
                  discountAmount={discountAmount}
                  discountReason={checkout.discountReason}
                  discountedItems={scope === "items" ? checkout.discountItems : {}}
                  grossBeforeDiscount={grossBeforeDiscount}
                  netDue={netDue}
                  taxDue={taxDue}
                  taxRatePct={taxRatePct}
                  tipAmount={tipAmount}
                  serviceChargeAmount={serviceChargeAmount}
                  serviceRatePct={serviceRatePct}
                  currency={currency}
                />

                {serviceEnabled && (
                  <ServiceSection
                    serviceType={checkout.serviceType}
                    waived={checkout.waiveService}
                    ratePct={Math.round(settingsServiceRate * 1000) / 10}
                    onTypeChange={(v) => checkout.setField("serviceType", v)}
                    onWaivedChange={(v) => checkout.setField("waiveService", v)}
                  />
                )}

                {tipEnabled && (
                  <TipSection
                    tip={checkout.tip}
                    preTipTotal={preTipTotal}
                    onChange={(v) => checkout.setField("tip", v)}
                  />
                )}

                <PaymentSection
                  paymentMethod={checkout.paymentMethod}
                  onSelectMethod={(m) => checkout.setField("paymentMethod", m)}
                  sinpeRef={checkout.sinpeRef}
                  onSinpeRefChange={(v) => checkout.setField("sinpeRef", v)}
                  tendered={checkout.tendered}
                  onTenderedChange={(v) => checkout.setField("tendered", v)}
                  totalDue={totalDue}
                  changeDue={changeDue}
                  currency={currency}
                />

                {/* Below the payment because most sales have none. The key
                    folds it away again for the next order. */}
                <DiscountSection
                  key={currentSelected.id}
                  discountType={checkout.discountType}
                  discountValue={checkout.discountValue}
                  discountReason={checkout.discountReason}
                  discountExceedsTotal={discountExceedsTotal}
                  discountAmount={discountAmount}
                  discountScope={scope}
                  discountItems={checkout.discountItems}
                  items={orderLines}
                  itemPickerDisabled={itemPickerDisabled}
                  noItemsSelected={discountNoItemsSelected}
                  baseGross={base.gross}
                  baseUnits={base.unitCount}
                  currency={currency}
                  currencySymbol={currencySymbol}
                  onTypeChange={(v) => checkout.setField("discountType", v)}
                  onValueChange={(v) => checkout.setField("discountValue", v)}
                  onReasonChange={(v) => checkout.setField("discountReason", v)}
                  onScopeChange={(v) => checkout.setField("discountScope", v)}
                  onToggleItem={checkout.toggleDiscountItem}
                  onItemQtyChange={checkout.setDiscountItemQty}
                  onClear={checkout.clearDiscount}
                />

                <InvoiceSection
                  needsInvoice={checkout.needsInvoice}
                  onNeedsInvoiceChange={(v) => checkout.setField("needsInvoice", v)}
                  invoiceName={checkout.invoiceName}
                  onInvoiceNameChange={(v) => checkout.setField("invoiceName", v)}
                  invoiceId={checkout.invoiceId}
                  onInvoiceIdChange={(v) => checkout.setField("invoiceId", v)}
                  invoiceEmail={checkout.invoiceEmail}
                  onInvoiceEmailChange={(v) => checkout.setField("invoiceEmail", v)}
                />
              </div>

              {/* Complete */}
              <div className="p-4 border-t border-warm-roast/10 bg-card shrink-0">
                <div className="flex gap-3">
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={handleVoidOrder}
                    disabled={completeOrderMut.isPending || isQueueingPayment || (conn === "offline" && !currentSelected.__local)}
                    isLoading={voidOrderMut.isPending}
                    leftIcon={!voidOrderMut.isPending && <Ban className="w-5 h-5" />}
                    className="px-4 text-red-600 dark:text-red-400 border-red-200 dark:border-red-900/40 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    {currentSelected.__local ? t("offline.discardLocal") : t("counter.void")}
                  </Button>
                  <Button
                    size="lg"
                    onClick={handleCompleteOrder}
                    disabled={!canCompleteCheckout || voidOrderMut.isPending || isQueueingPayment}
                    isLoading={completeOrderMut.isPending || isQueueingPayment}
                    leftIcon={!completeOrderMut.isPending && <CheckCircle2 className="w-5 h-5" />}
                    className="flex-1 px-4 bg-coffee-fruit hover:bg-fruit-light text-white border-transparent"
                  >
                    {t("counter.completeCheckout")}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

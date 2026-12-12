"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useOpenShift, useCloseShift } from "@/lib/hooks";
import type { CountedBreakdown, ShiftSummary } from "@/lib/types";
import { cn, formatMoney, isZeroMoney } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Modal } from "@/components/ui/Modal";
import { useToast, useConfirm } from "@/components/ui/Feedback";
import { DenominationCounter, denominationTotal } from "@/components/DenominationCounter";
import { useT } from "@/lib/i18n/LanguageContext";
import { useOutbox } from "@/lib/offline/useOutbox";
import { useConnectionStatus } from "@/lib/offline/useConnectionStatus";
import { enqueueOpenShift } from "@/lib/offline/outbox";
import { isNetworkError } from "@/lib/offline/sync";
import { SyncQueueDialog } from "@/components/SyncQueueDialog";

/**
 * Opening and closing a shift is a floor-staff action, not an admin one —
 * the person who counts the drawer is the person working the till. These
 * dialogs are shared so the Counter and the admin Cash Drawer page drive
 * the exact same flow; the RPCs behind them (`open_shift` / `close_shift`)
 * are granted to every authenticated user and stamp `opened_by`/`closed_by`,
 * so the audit trail stands on its own without a role gate.
 */

export function OpenShiftDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const openMut = useOpenShift();
  const [openingFloat, setOpeningFloat] = useState("");
  const [isQueueing, setIsQueueing] = useState(false);
  const conn = useConnectionStatus();

  // One id per dialog open (not per tap) — a double-tap or a
  // dropped-response retry on the SAME attempt reuses it, so open_shift's
  // idempotency check (migration 00019) turns a retry into a clean no-op
  // instead of "a shift is already open".
  const [clientUuid] = useState(() => crypto.randomUUID());

  const queueOffline = (value: number) => {
    setIsQueueing(true);
    // No matching idempotency key on the offline path — enqueueOpenShift
    // mints its own outbox id (the client_uuid the RPC will see once this
    // drains), independent of the one guarding the online attempt above.
    enqueueOpenShift(value)
      .then(() => onClose())
      .finally(() => setIsQueueing(false));
  };

  const handleOpenShift = () => {
    const value = Math.max(0, parseFloat(openingFloat) || 0);

    if (conn === "offline") {
      queueOffline(value);
      return;
    }

    openMut.mutate(
      { openingFloat: value, clientUuid },
      {
        onSuccess: onClose,
        onError: (err) => {
          // navigator.onLine said "online" but the request itself
          // couldn't reach Supabase — queue it rather than stranding the
          // cashier with no way to open a drawer at all.
          if (isNetworkError(err)) {
            queueOffline(value);
            return;
          }
          toast(t("cash.errorGeneric"));
        },
      }
    );
  };

  return (
    <Modal
      onClose={onClose}
      title={t("cash.openShift")}
      footer={
        <Button
          size="lg"
          className="w-full bg-coffee-fruit hover:bg-fruit-light text-white border-transparent"
          isLoading={openMut.isPending || isQueueing}
          onClick={handleOpenShift}
        >
          {t("cash.openShiftButton")}
        </Button>
      }
    >
      <div>
        <Label className="mb-1 block">{t("cash.openingFloat")}</Label>
        <Input
          type="number"
          inputMode="numeric"
          step={1}
          min={0}
          autoFocus
          value={openingFloat}
          onChange={(e) => setOpeningFloat(e.target.value)}
          placeholder="0"
        />
      </div>
    </Modal>
  );
}

export function CloseShiftDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const closeMut = useCloseShift();
  const [breakdown, setBreakdown] = useState<CountedBreakdown>({});
  const [closingNote, setClosingNote] = useState("");
  // Card and SINPE totals as staff read them off the terminal batch report
  // and the bank. Kept as strings so an untouched field ("") stays distinct
  // from a typed 0 — both are required, and 0 is a valid answer.
  const [cardTotal, setCardTotal] = useState("");
  const [sinpeTotal, setSinpeTotal] = useState("");
  const [showQueue, setShowQueue] = useState(false);
  // Blind count: the expected figure and the variance stay hidden until
  // close_shift has recorded the count. Showing them while counting lets
  // a cashier "count" to whatever the screen says, which is the one thing
  // a drawer reconciliation exists to prevent. close_shift returns the
  // final summary, so the reveal is the server's own numbers.
  const [closed, setClosed] = useState<ShiftSummary | null>(null);
  // close_shift computes the Z-report from what the SERVER already knows —
  // it has no idea a device still has unsent sales in its own outbox. This
  // guard lives here (not at the counter/admin call sites) so every path
  // to this dialog inherits it: closing early would understate the
  // drawer's expected cash by exactly what's still queued.
  const { pendingCount, failedCount } = useOutbox();
  const blockedByOutbox = pendingCount + failedCount;

  const countedTotal = denominationTotal(breakdown);
  const nonCashMissing = cardTotal.trim() === "" || sinpeTotal.trim() === "";
  const toAmount = (v: string) => Math.max(0, Math.round(Number(v) || 0));

  const handleCloseShift = async () => {
    if (!(await confirmDialog(t("cash.confirmClose")))) return;
    closeMut.mutate(
      {
        countedCash: countedTotal,
        countedBreakdown: breakdown,
        note: closingNote.trim() || null,
        countedCard: toAmount(cardTotal),
        countedSinpe: toAmount(sinpeTotal),
      },
      {
        onSuccess: (summary) => setClosed(summary),
        onError: () => toast(t("cash.errorGeneric")),
      }
    );
  };

  if (closed) {
    return <ShiftClosedResult summary={closed} onClose={onClose} />;
  }

  return (
    <Modal
      onClose={onClose}
      title={t("cash.closeShiftTitle")}
      size="xl"
      footer={
        <Button
          size="lg"
          className="w-full bg-coffee-fruit hover:bg-fruit-light text-white border-transparent"
          isLoading={closeMut.isPending}
          disabled={blockedByOutbox > 0 || nonCashMissing}
          onClick={handleCloseShift}
        >
          {t("cash.closeShiftButton")}
        </Button>
      }
    >
      <div className="space-y-5">
        {blockedByOutbox > 0 && (
          <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-950/30 space-y-3">
            <p className="flex items-start gap-2 text-sm font-medium text-red-800 dark:text-red-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              {t("cash.cannotCloseWithPending", { n: blockedByOutbox })}
            </p>
            <Button size="sm" variant="secondary" onClick={() => setShowQueue(true)}>
              {t("cash.viewPendingOrders")}
            </Button>
          </div>
        )}
        {showQueue && <SyncQueueDialog onClose={() => setShowQueue(false)} />}
        <div className="space-y-1">
          <p className="text-sm text-expresso/60">{t("cash.countTheDrawer")}</p>
          <p className="text-xs text-expresso/50">{t("cash.blindCountHint")}</p>
        </div>
        <DenominationCounter breakdown={breakdown} onChange={setBreakdown} />

        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-sm font-medium text-expresso">{t("cash.nonCashTitle")}</p>
            <p className="text-xs text-expresso/50">{t("cash.nonCashHint")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label className="mb-1 block">{t("cash.cardTotal")}</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={cardTotal}
                onChange={(e) => setCardTotal(e.target.value)}
                placeholder="0"
              />
            </div>
            <div>
              <Label className="mb-1 block">{t("cash.sinpeTotal")}</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={sinpeTotal}
                onChange={(e) => setSinpeTotal(e.target.value)}
                placeholder="0"
              />
            </div>
          </div>
        </div>

        <div>
          <Label className="mb-1 block">{t("cash.closingNote")}</Label>
          <Input
            type="text"
            value={closingNote}
            onChange={(e) => setClosingNote(e.target.value)}
            placeholder={t("cash.closingNotePlaceholder")}
          />
        </div>
      </div>
    </Modal>
  );
}

/** The reveal after a blind count: what was counted against what the server expected. */
function ShiftClosedResult({ summary, onClose }: { summary: ShiftSummary; onClose: () => void }) {
  const t = useT();

  return (
    <Modal
      onClose={onClose}
      title={t("cash.shiftClosedTitle")}
      footer={
        <Button size="lg" className="w-full" onClick={onClose}>
          {t("common.close")}
        </Button>
      }
    >
      <div className="space-y-5">
        <ReconcileBlock
          countedLabel={t("cash.countedCash")}
          expectedLabel={t("cash.expectedCash")}
          counted={summary.counted_cash}
          expected={summary.expected_cash}
          variance={summary.cash_variance}
        />
        {summary.counted_card != null && (
          <ReconcileBlock
            countedLabel={t("cash.countedCard")}
            expectedLabel={t("cash.expectedCard")}
            counted={summary.counted_card}
            expected={summary.expected_card}
            variance={summary.card_variance}
          />
        )}
        {summary.counted_sinpe != null && (
          <ReconcileBlock
            countedLabel={t("cash.countedSinpe")}
            expectedLabel={t("cash.expectedSinpe")}
            counted={summary.counted_sinpe}
            expected={summary.expected_sinpe}
            variance={summary.sinpe_variance}
          />
        )}
      </div>
    </Modal>
  );
}

/** One counted-vs-expected pair with its variance, shared by cash, card and SINPE. */
function ReconcileBlock({
  countedLabel,
  expectedLabel,
  counted,
  expected,
  variance,
}: {
  countedLabel: string;
  expectedLabel: string;
  counted: number | null;
  expected: number;
  variance: number | null;
}) {
  const t = useT();
  const countedValue = counted ?? 0;
  const diff = variance ?? countedValue - expected;
  // Strict equality would paint a genuinely balanced drawer red over a
  // numeric(10,2) round-trip artifact — and over the centimos the IVA split
  // leaves in the expected figure, which no till can actually be short of.
  // isZeroMoney compares on the displayed (whole-colón) value.
  const balanced = isZeroMoney(diff);

  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center p-4 rounded-xl bg-warm-roast/5 border border-warm-roast/10">
        <span className="text-sm font-medium text-expresso/70">{countedLabel}</span>
        <span className="font-bold text-expresso tabular-nums">{formatMoney(countedValue, "CRC")}</span>
      </div>
      <div className="flex justify-between items-center p-4 rounded-xl bg-warm-roast/5 border border-warm-roast/10">
        <span className="text-sm font-medium text-expresso/70">{expectedLabel}</span>
        <span className="font-bold text-expresso tabular-nums">{formatMoney(expected, "CRC")}</span>
      </div>
      <div
        className={cn(
          "flex items-center justify-between p-4 rounded-xl border",
          balanced
            ? "bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-900/40"
            : "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/40"
        )}
      >
        <span className="flex items-center gap-2 text-sm font-medium text-expresso">
          {balanced ? (
            <CheckCircle2 className="w-4 h-4 text-green-600 dark:text-green-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />
          )}
          {balanced ? t("cash.balanced") : diff > 0 ? t("cash.over") : t("cash.short")}
        </span>
        <span
          className={cn(
            "font-bold tabular-nums",
            balanced ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"
          )}
        >
          {!balanced && diff > 0 ? "+" : ""}
          {formatMoney(diff, "CRC")}
        </span>
      </div>
    </div>
  );
}

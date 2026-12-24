"use client";

import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useOutbox } from "@/lib/offline/useOutbox";
import type { OutboxEntry } from "@/lib/offline/types";
import { useT } from "@/lib/i18n/LanguageContext";
import { cn, formatMoney } from "@/lib/utils";
import { useConfirm } from "@/components/ui/Feedback";
import { isConflict } from "@/lib/offline/outbox";
import { RefreshCw } from "lucide-react";

/**
 * The queue panel for orders taken offline — what's still pending, what
 * synced (and as which real order number, so it can be matched against
 * paper), and what failed and needs a human. Reuses Modal, the same
 * primitive the shift open/close dialogs use.
 */
export function SyncQueueDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { entries, retryEntry, retryAll, dismissConflict, kickNow } = useOutbox();

  // Newest first — staff scanning the panel care most about what just
  // happened, not the oldest thing still stuck in backoff.
  const sorted = [...entries].sort((a, b) => b.seq - a.seq);

  return (
    <Modal
      onClose={onClose}
      title={t("offline.queueTitle")}
      size="lg"
      footer={
        <div className="flex gap-3">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => void kickNow()}
            leftIcon={<RefreshCw className="w-4 h-4" />}
          >
            {t("offline.refresh")}
          </Button>
          <Button
            className="flex-1 bg-coffee-fruit hover:bg-fruit-light text-white border-transparent"
            onClick={() => retryAll()}
          >
            {t("offline.retryAll")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {sorted.length === 0 ? (
          <p className="text-sm text-expresso/60 text-center py-6">{t("offline.queueEmpty")}</p>
        ) : (
          sorted.map((entry) => (
            <QueueRow key={entry.id} entry={entry} onRetry={retryEntry} onDismiss={dismissConflict} />
          ))
        )}
      </div>
    </Modal>
  );
}

function QueueRow({
  entry,
  onRetry,
  onDismiss,
}: {
  entry: OutboxEntry;
  onRetry: (id: string) => void;
  onDismiss: (id: string) => Promise<boolean>;
}) {
  const t = useT();
  const confirmDialog = useConfirm();
  const { snapshot } = entry;

  // A location mismatch (Phase 4) isn't a real failure needing
  // investigation — it's "you're not at the shop this was queued for
  // right now," resolved by switching back, so it gets its own label and
  // a neutral color instead of the red "something's wrong" treatment.
  const isLocationMismatch = entry.status === "failed" && entry.lastErrorCode === "location_mismatch";

  // Retrying can never clear one of these: the order is already settled on
  // the server. A person has to check it and say so.
  const conflict = isConflict(entry);
  const conflictText = !conflict
    ? null
    : entry.lastErrorCode === "conflict_already_paid"
      ? t("offline.conflictAlreadyPaid")
      : t("offline.conflictVoided");

  const handleDismiss = async () => {
    if (await confirmDialog(t("offline.confirmDismissConflict", {
      total: formatMoney(snapshot.totalAmount, snapshot.currency),
    }))) await onDismiss(entry.id);
  };

  const stateLabel = isLocationMismatch
    ? t("offline.stateLocationMismatch")
    : entry.status === "failed"
      ? t("offline.stateFailed")
      : entry.status === "done"
        ? entry.result?.orderNumber != null
          ? t("offline.syncedAs", { n: entry.result.orderNumber })
          : t("offline.stateSynced")
        : entry.status === "inflight"
          ? t("offline.stateSending")
          : t("offline.statePending");

  const stateClass = isLocationMismatch
    ? "bg-warm-roast/10 text-expresso/70"
    : entry.status === "failed"
      ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"
      : entry.status === "done"
        ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
        : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300";

  const itemLabel = snapshot.itemCount === 1 ? t("common.item") : t("common.items");
  const discrepancy = entry.result?.discrepancy ?? 0;

  return (
    <div className="p-3 rounded-xl border border-warm-roast/10 bg-warm-roast/5 space-y-1.5">
      <div className="flex justify-between items-center">
        <span className="font-mono font-semibold text-sm text-expresso">{entry.offlineRef}</span>
        <span className={cn("px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wide", stateClass)}>
          {stateLabel}
        </span>
      </div>
      <div className="flex justify-between text-xs text-expresso/60">
        <span>
          {snapshot.tableName ?? t("common.takeaway")} · {snapshot.itemCount} {itemLabel}
        </span>
        <span className="font-medium text-expresso/80">
          {formatMoney(snapshot.totalAmount, snapshot.currency)}
        </span>
      </div>
      {discrepancy !== 0 && (
        <div className="text-xs text-amber-700 dark:text-amber-400">
          {t("offline.discrepancy", {
            server: formatMoney(snapshot.totalAmount + discrepancy, snapshot.currency),
            charged: formatMoney(snapshot.totalAmount, snapshot.currency),
          })}
        </div>
      )}
      {entry.status === "failed" && (
        <div className="space-y-2 pt-1">
          {isLocationMismatch ? (
            <p className="text-xs text-expresso/60">{t("offline.switchToSend")}</p>
          ) : conflictText ? (
            <p className="text-xs text-red-700 dark:text-red-400">{conflictText}</p>
          ) : (
            entry.lastError && (
              <p className="text-xs text-red-700 dark:text-red-400">
                {t("offline.lastError")}: {entry.lastError}
              </p>
            )
          )}
          {conflict ? (
            <Button size="sm" variant="secondary" onClick={handleDismiss}>
              {t("offline.dismissConflict")}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => onRetry(entry.id)}>
              {t("offline.retry")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

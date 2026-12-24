"use client";

import { useCallback, useEffect, useState } from "react";
import { discardLocalEntry, dismissConflict, listOutboxEntries, subscribeOutbox } from "./outbox";
import { kickNow, retryAll, retryEntry } from "./sync";
import type { OutboxEntry } from "./types";

export function useOutbox() {
  const [entries, setEntries] = useState<OutboxEntry[]>([]);

  const refresh = useCallback(() => {
    void listOutboxEntries().then(setEntries);
  }, []);

  useEffect(() => {
    refresh();
    return subscribeOutbox(refresh);
  }, [refresh]);

  const pendingCount = entries.filter((e) => e.status === "pending" || e.status === "inflight").length;
  const failedCount = entries.filter((e) => e.status === "failed").length;

  return {
    entries,
    pendingCount,
    failedCount,
    retryEntry,
    retryAll,
    discardLocalEntry,
    dismissConflict,
    kickNow,
  };
}

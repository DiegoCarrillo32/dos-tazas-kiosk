"use client";

import { useSyncExternalStore } from "react";

const subscribe = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

/**
 * Plain browser online/offline — the "degraded" case (browser says online
 * but Supabase isn't actually reachable, e.g. a captive portal) is
 * layered on top of this by the caller, combining it with whether the
 * outbox has a pending entry that just failed transiently (see
 * OfflineBanner). Keeping that composition at the call site instead of
 * baking it in here means this hook stays reusable anywhere a plain
 * online/offline signal is enough (e.g. disabling refund/void buttons).
 */
export function useConnectionStatus(): "online" | "offline" {
  // The server always answers "online". Node has a `navigator` too, but with no
  // `onLine`, which used to send every page with the offline banner in it.
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true
  );

  return online ? "online" : "offline";
}

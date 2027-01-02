import type { ServiceType } from "./types";

/** `orderId` is the id the Counter lists it under, `local:…` when queued offline. */
export type CheckoutHandoff = { orderId: string; serviceType: ServiceType };

const KEY = "dt-checkout-handoff";

/**
 * The order the Floor just created to be charged right away, for the Counter
 * to open already selected. Not in the URL: offline, the service worker only
 * has /pos/counter cached without a query string. And not in memory: offline,
 * that navigation is a full page load.
 */
export function setCheckoutHandoff(next: CheckoutHandoff | null) {
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: the Counter opens with nothing selected.
  }
}

export function peekCheckoutHandoff(): CheckoutHandoff | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

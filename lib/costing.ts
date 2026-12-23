import type { Order, RecipeItem } from "./types";

/** Minimum margin agreed for discounts (cost sheet v7, cell Q1). */
export const MIN_MARGIN = 0.5;

/** Cost of one unit from its recipe lines; null when it has no recipe. */
export function recipeCost(lines: Pick<RecipeItem, "quantity" | "ingredient">[]): number | null {
  if (lines.length === 0) return null;
  return lines.reduce((sum, l) => sum + Number(l.quantity) * Number(l.ingredient?.unit_cost ?? 0), 0);
}

/** Menu prices include IVA; profit is measured on the price without it. */
export function netOfTax(grossPrice: number, taxRate: number): number {
  return grossPrice / (1 + taxRate);
}

/** Share of the price (without IVA) left after the recipe cost. */
export function margin(grossPrice: number, cost: number, taxRate: number): number | null {
  const net = netOfTax(grossPrice, taxRate);
  if (net <= 0) return null;
  return (net - cost) / net;
}

/**
 * Cost and profit of a sold order, from the cost frozen on each line at sale
 * time. `complete` is false when some line had no recipe (unit_cost null),
 * so the profit shown is an upper bound.
 */
export function orderProfit(order: Pick<Order, "subtotal" | "service_charge_amount" | "order_items">): {
  cost: number;
  profit: number;
  complete: boolean;
} {
  const items = order.order_items ?? [];
  let cost = 0;
  let complete = items.length > 0;
  for (const item of items) {
    if (item.unit_cost == null) complete = false;
    else cost += Number(item.unit_cost) * item.quantity;
  }
  // subtotal is the order's net (IVA removed, discounts applied) and folds in
  // the table-service charge (00034), which is not product revenue.
  const net = Number(order.subtotal) - Number(order.service_charge_amount ?? 0);
  return { cost, profit: net - cost, complete };
}

/** ₡6.50 — unit costs are often below one colón, so keep two decimals. */
export function formatUnitCost(n: number | string | null): string {
  return "₡" + Number(n ?? 0).toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

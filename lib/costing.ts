import type { Order, OrderItem, OrderItemModifier, RecipeItem } from "./types";

/** Minimum margin agreed for discounts (cost sheet v7, cell Q1). */
export const MIN_MARGIN = 0.5;

/** Cost of one unit from its recipe lines; null when it has no recipe. */
export function recipeCost(lines: Pick<RecipeItem, "quantity" | "ingredient">[]): number | null {
  if (lines.length === 0) return null;
  return lines.reduce((sum, l) => sum + Number(l.quantity) * Number(l.ingredient?.unit_cost ?? 0), 0);
}

/**
 * Share of the price left after the recipe cost.
 *
 * Measured on the full menu price: no IVA is handed over sale by sale, so all
 * of it is income, and the IVA paid on ingredients is a real cost (ingredient
 * prices already include it).
 */
export function margin(price: number, cost: number): number | null {
  if (price <= 0) return null;
  return (price - cost) / price;
}

type CostedItem = Pick<OrderItem, "id" | "menu_item_id" | "quantity" | "total_price" | "unit_cost"> & {
  menu_item?: { name: string } | null;
  modifiers?: Pick<OrderItemModifier, "extra_price">[];
};

/** The order columns profit is computed from. */
export type CostedOrder = Pick<
  Order,
  "created_at" | "total_amount" | "tip_amount" | "service_charge_amount" | "discount_scope"
> & { order_items?: CostedItem[] };

export type Profit = {
  /** What customers paid for the products: after discounts, without tip or servicio. */
  sales: number;
  /** The part of `sales` whose cost is unknown. It is in neither `cost` nor `profit`. */
  uncosted: number;
  cost: number;
  /** (sales - uncosted) - cost */
  profit: number;
};

const ZERO: Profit = { sales: 0, uncosted: 0, cost: 0, profit: 0 };

function add(a: Profit, b: Profit): Profit {
  return {
    sales: a.sales + b.sales,
    uncosted: a.uncosted + b.uncosted,
    cost: a.cost + b.cost,
    profit: a.profit + b.profit,
  };
}

/**
 * Profit of each line, from the cost frozen on it at sale time.
 *
 * Two things have no cost and go to `uncosted` instead of counting as free:
 * lines without unit_cost (no recipe, or sold before recipes existed), and
 * paid extras (combos, oat milk...), which recipes do not cover yet.
 */
function lineProfits(order: CostedOrder): { item: CostedItem; result: Profit }[] {
  const items = order.order_items ?? [];
  // Lines keep list prices, so the order's discount is split over the lines
  // it was taken against, as sales_summary does (00033).
  const scope = order.discount_scope as { items?: { order_item_id: string; quantity: number }[] } | null;
  const base = items.map((i) => {
    const total = Number(i.total_price);
    if (!scope) return total;
    const units = scope.items?.find((s) => s.order_item_id === i.id)?.quantity ?? 0;
    return (total * units) / i.quantity;
  });
  const baseTotal = base.reduce((s, b) => s + b, 0);
  const listTotal = items.reduce((s, i) => s + Number(i.total_price), 0);
  const paid =
    Number(order.total_amount) - Number(order.tip_amount ?? 0) - Number(order.service_charge_amount ?? 0);
  const discount = listTotal - paid;

  return items.map((item, idx) => {
    const list = Number(item.total_price);
    const sales = list - (baseTotal > 0 ? (discount * base[idx]) / baseTotal : 0);
    if (item.unit_cost == null) return { item, result: { sales, uncosted: sales, cost: 0, profit: 0 } };
    const extras = (item.modifiers ?? []).reduce((s, m) => s + Number(m.extra_price), 0) * item.quantity;
    const uncosted = list > 0 ? (sales * extras) / list : 0;
    const cost = Number(item.unit_cost) * item.quantity;
    return { item, result: { sales, uncosted, cost, profit: sales - uncosted - cost } };
  });
}

export function orderProfit(order: CostedOrder): Profit {
  return lineProfits(order).reduce((sum, l) => add(sum, l.result), ZERO);
}

export type ProfitReport = {
  total: Profit;
  /** Days with sales only, newest first. */
  days: (Profit & { date: string })[];
  /** Most profitable first. */
  products: (Profit & { id: string; name: string; quantity: number })[];
};

/** Profit per local business day and per product, from completed orders. */
export function profitReport(orders: CostedOrder[], timeZone: string): ProfitReport {
  let total = ZERO;
  const days = new Map<string, Profit>();
  const products = new Map<string, ProfitReport["products"][number]>();
  // en-CA formats as YYYY-MM-DD.
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone });

  for (const order of orders) {
    const date = dayFormat.format(new Date(order.created_at));
    for (const { item, result } of lineProfits(order)) {
      total = add(total, result);
      days.set(date, add(days.get(date) ?? ZERO, result));
      const prev = products.get(item.menu_item_id);
      products.set(item.menu_item_id, {
        ...add(prev ?? ZERO, result),
        id: item.menu_item_id,
        name: item.menu_item?.name ?? "—",
        quantity: (prev?.quantity ?? 0) + item.quantity,
      });
    }
  }

  return {
    total,
    days: [...days].map(([date, p]) => ({ date, ...p })).sort((a, b) => b.date.localeCompare(a.date)),
    products: [...products.values()].sort((a, b) => b.profit - a.profit || b.sales - a.sales),
  };
}

/** ₡6.50 — unit costs are often below one colón, so keep two decimals. */
export function formatUnitCost(n: number | string | null): string {
  return "₡" + Number(n ?? 0).toLocaleString("es-CR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

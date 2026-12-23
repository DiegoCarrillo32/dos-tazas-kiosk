import { describe, expect, it } from "vitest";
import { margin, orderProfit, profitReport, recipeCost, type CostedOrder } from "./costing";
import type { Ingredient } from "./types";

const ing = (unit_cost: number) => ({ unit_cost } as Ingredient);

describe("recipeCost", () => {
  it("is null without a recipe, so 'no recipe' never reads as free", () => {
    expect(recipeCost([])).toBeNull();
  });
  it("adds quantity × unit cost (espresso from the v7 sheet)", () => {
    const cost = recipeCost([
      { quantity: 14, ingredient: ing(6.5) },
      { quantity: 1, ingredient: ing(27.12) },
      { quantity: 1, ingredient: ing(20.34) },
    ]);
    expect(cost).toBeCloseTo(138.46, 2);
  });
});

describe("margin", () => {
  it("measures on the full price", () => {
    expect(margin(1000, 400)).toBeCloseTo(0.6, 5);
    expect(margin(0, 400)).toBeNull();
  });
});

type Line = {
  product?: string;
  quantity?: number;
  price: number;
  unit_cost: number | null;
  extras?: number[];
};

/** An order whose lines are priced `price` each (extras included). */
function order(lines: Line[], over: Partial<CostedOrder> = {}): CostedOrder {
  const order_items = lines.map((l, i) => ({
    id: `line-${i}`,
    menu_item_id: l.product ?? `p${i}`,
    quantity: l.quantity ?? 1,
    total_price: l.price * (l.quantity ?? 1),
    unit_cost: l.unit_cost,
    menu_item: { name: l.product ?? `p${i}` },
    modifiers: (l.extras ?? []).map((extra_price) => ({ extra_price })),
  }));
  return {
    created_at: "2026-12-24T18:00:00Z",
    total_amount: order_items.reduce((s, i) => s + i.total_price, 0),
    tip_amount: 0,
    service_charge_amount: 0,
    discount_scope: null,
    order_items,
    ...over,
  };
}

describe("orderProfit", () => {
  it("uses the full price and the cost frozen on each line", () => {
    const r = orderProfit(order([{ price: 1500, quantity: 2, unit_cost: 138.46 }]));
    expect(r.cost).toBeCloseTo(276.92, 2);
    expect(r.profit).toBeCloseTo(2723.08, 2);
    expect(r.uncosted).toBe(0);
  });
  it("keeps an uncosted line out of the profit instead of treating it as free", () => {
    const r = orderProfit(order([{ price: 2000, unit_cost: 244 }, { price: 500, quantity: 2, unit_cost: null }]));
    expect(r).toEqual({ sales: 3000, uncosted: 1000, cost: 244, profit: 1756 });
  });
  it("keeps the price of paid extras out of the profit", () => {
    // Waffle ₡3,000 + ₡1,200 combo drink whose cost nobody recorded.
    const r = orderProfit(order([{ price: 4200, unit_cost: 1161, extras: [1200, 0] }]));
    expect(r).toEqual({ sales: 4200, uncosted: 1200, cost: 1161, profit: 1839 });
  });
  it("spreads an order-wide discount over every line", () => {
    const r = orderProfit(
      order([{ price: 2000, unit_cost: 200 }, { price: 1000, unit_cost: null }], { total_amount: 2700 })
    );
    expect(r).toEqual({ sales: 2700, uncosted: 900, cost: 200, profit: 1600 });
  });
  it("charges an item-scoped discount only to its line", () => {
    const r = orderProfit(
      order([{ price: 2000, quantity: 2, unit_cost: 200 }, { price: 1000, unit_cost: null }], {
        total_amount: 4000,
        discount_scope: { items: [{ order_item_id: "line-0", quantity: 1 }] },
      })
    );
    expect(r).toEqual({ sales: 4000, uncosted: 1000, cost: 400, profit: 2600 });
  });
  it("leaves tip and table-service charge out", () => {
    const r = orderProfit(
      order([{ price: 1000, unit_cost: 300 }], { total_amount: 1300, tip_amount: 200, service_charge_amount: 100 })
    );
    expect(r.profit).toBe(700);
  });
});

describe("profitReport", () => {
  const report = profitReport(
    [
      // 7 PM on Dec 24 in Costa Rica is already Dec 25 in UTC.
      order([{ product: "Latte", price: 2300, unit_cost: 385 }], { created_at: "2026-12-25T01:00:00Z" }),
      order([{ product: "Latte", price: 2300, unit_cost: 385 }, { product: "Galleta", price: 500, unit_cost: null }], {
        created_at: "2026-12-26T16:00:00Z",
      }),
      order([{ product: "Waffle", price: 3000, unit_cost: 1000, quantity: 3 }], { created_at: "2026-12-26T17:00:00Z" }),
    ],
    "America/Costa_Rica"
  );
  it("groups by Costa Rica day, newest first, skipping days without sales", () => {
    expect(report.days.map((d) => [d.date, d.profit, d.uncosted])).toEqual([
      ["2026-12-26", 1915 + 6000, 500],
      ["2026-12-24", 1915, 0],
    ]);
  });
  it("ranks products by profit", () => {
    expect(report.products.map((p) => [p.name, p.quantity, p.profit])).toEqual([
      ["Waffle", 3, 6000],
      ["Latte", 2, 3830],
      ["Galleta", 1, 0],
    ]);
  });
  it("adds up the same by day, by product and in total", () => {
    const sum = (rows: { profit: number }[]) => rows.reduce((s, r) => s + r.profit, 0);
    expect(sum(report.days)).toBe(report.total.profit);
    expect(sum(report.products)).toBe(report.total.profit);
  });
});

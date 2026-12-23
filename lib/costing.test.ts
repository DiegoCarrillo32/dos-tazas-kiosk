import { describe, expect, it } from "vitest";
import { margin, orderProfit, recipeCost } from "./costing";
import type { Ingredient, OrderItem } from "./types";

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
  it("measures on the price without IVA", () => {
    // ₡1,130 with 13% IVA is ₡1,000 net; cost ₡400 leaves 60%.
    expect(margin(1130, 400, 0.13)).toBeCloseTo(0.6, 5);
  });
});

describe("orderProfit", () => {
  const line = (unit_cost: number | null, quantity = 1) => ({ unit_cost, quantity } as OrderItem);
  it("uses the cost frozen on each line", () => {
    const r = orderProfit({ subtotal: 2654.87, service_charge_amount: 0, order_items: [line(138.46, 2)] });
    expect(r.cost).toBeCloseTo(276.92, 2);
    expect(r.profit).toBeCloseTo(2377.95, 2);
    expect(r.complete).toBe(true);
  });
  it("flags orders with an uncosted line", () => {
    expect(orderProfit({ subtotal: 1000, service_charge_amount: 0, order_items: [line(null)] }).complete).toBe(false);
  });
  it("leaves the table-service charge out of product revenue", () => {
    const r = orderProfit({ subtotal: 1100, service_charge_amount: 100, order_items: [line(300)] });
    expect(r.profit).toBe(700);
  });
});

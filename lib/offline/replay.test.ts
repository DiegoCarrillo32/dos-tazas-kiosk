import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxEntry } from "./types";

// What the drain does with an answer that says "I already have this one".
// Getting it wrong either loses a payment or charges a sale twice, and it
// only ever happens on a connection that dropped at the worst moment — so
// it is pinned here rather than left to be found at the till.
const syncOfflineOrder = vi.fn();
const syncOfflinePayment = vi.fn();
vi.mock("@/lib/queries", () => ({
  openShift: vi.fn(),
  syncOfflineOrder: (p: unknown) => syncOfflineOrder(p),
  syncOfflinePayment: (p: unknown) => syncOfflinePayment(p),
  cartItemsToRpcItems: vi.fn(),
  getLocationId: vi.fn(),
}));
vi.mock("./db", () => ({
  readMeta: async () => "location-1",
  writeMeta: async () => {},
  deleteOutboxEntry: vi.fn(),
  getAllOutboxEntries: vi.fn(),
  getDeviceId: vi.fn(),
  getOutboxEntry: vi.fn(),
  nextSeq: vi.fn(),
  putOutboxEntry: vi.fn(),
  updateOutboxEntry: vi.fn(),
}));

const { runEntry } = await import("./sync");

const answer = (status: "parked" | "completed", replayed: boolean) => ({
  order_id: "order-1",
  order_number: 7,
  status,
  replayed,
  total_amount: 1400,
  server_total_amount: 1400,
  discrepancy: 0,
  warnings: [],
});

const entry = (overrides: Partial<OutboxEntry>): OutboxEntry =>
  ({
    id: "key-1",
    kind: "create_order",
    status: "inflight",
    queuedAtEpochMs: Date.now(),
    offlineRef: "OFF-KEY1",
    deviceId: "device-1",
    locationId: "location-1",
    serverOrderId: null,
    expectedShiftId: null,
    items: [{ menu_item_id: "item-1", quantity: 1, modifier_option_ids: [] }],
    ...overrides,
  }) as OutboxEntry;

const payment = { payment_method: "cash", service_type: "takeaway" } as OutboxEntry["payment"];

describe("runEntry on a replay", () => {
  beforeEach(() => {
    syncOfflineOrder.mockReset();
    syncOfflinePayment.mockReset();
  });

  it("pays an order that had already landed unpaid, instead of dropping the payment", async () => {
    syncOfflineOrder.mockResolvedValue(answer("parked", true));
    syncOfflinePayment.mockResolvedValue(answer("completed", false));

    const res = await runEntry(entry({ kind: "create_and_pay", payment }));

    expect(syncOfflinePayment.mock.calls.length).toBe(1);
    expect(syncOfflinePayment.mock.calls[0][0]).toMatchObject({ orderId: "order-1", clientUuid: "key-1", payment });
    expect(res).toMatchObject({ ok: true, result: { status: "completed" } });
  });

  it("does not pay again a sale that went through in one shot", async () => {
    syncOfflineOrder.mockResolvedValue(answer("completed", false));
    await runEntry(entry({ kind: "create_and_pay", payment }));
    expect(syncOfflinePayment.mock.calls.length).toBe(0);
  });

  it("leaves a replayed order with no payment alone", async () => {
    syncOfflineOrder.mockResolvedValue(answer("parked", true));
    const res = await runEntry(entry({}));
    expect(syncOfflinePayment.mock.calls.length).toBe(0);
    expect(res).toMatchObject({ ok: true, result: { status: "parked" } });
  });

  it("reports someone else's payment as a conflict", async () => {
    syncOfflinePayment.mockResolvedValue({ conflict: "already_paid", order_id: "order-1" });
    const res = await runEntry(entry({ kind: "pay_order", serverOrderId: "order-1", payment }));
    expect(res).toMatchObject({ ok: false, code: "conflict_already_paid" });
  });
});

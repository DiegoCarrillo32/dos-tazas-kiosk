// App-level types layered on the generated database schema
// (lib/database.types.ts, regenerated from the live project — see its
// header). Table-backed types below are DERIVED from that schema, not
// hand-duplicated: a column renamed or dropped in a migration becomes a
// compile error here instead of a silent runtime mismatch. RPC return
// shapes (ShiftSummary, SalesSummary, ...) and client-only shapes
// (CartItem, ...) further down have no table to derive from and stay
// hand-written.

import type { Tables } from "./database.types";

export type Location = Tables<"locations">;

export type UserProfile = Omit<Tables<"user_profiles">, "role"> & {
  role: "admin" | "staff";
};

/**
 * A user's membership + role at one location (supabase/migrations/00023).
 * Authoritative for role as of 00024 — `UserProfile.role` above is kept in
 * sync for a single-location caller by the 00021 trigger but is scoped to
 * a user's whole account, not one location; prefer this once a user can
 * belong to more than one location (Phase 3).
 */
export type LocationMember = Tables<"location_members">;

/**
 * A row in the active location's staff roster (app/admin/staff/page.tsx),
 * sourced from `location_members` joined to `user_profiles` — not
 * `UserProfile` directly, since `role` and `created_at` here are specific
 * to THIS location's membership, not the account as a whole.
 */
export type StaffMember = {
  id: string;
  role: "admin" | "staff";
  first_name: string | null;
  last_name: string | null;
  /** When this membership was created, not when the account was. */
  created_at: string;
};

/**
 * Return shape of the `session_context()` RPC (00026) — the one call
 * behind the login landing hub, the admin/POS layout role gates, and the
 * (Phase 3) location switcher. `role` is the caller's role at
 * `active_location_id` specifically, not a global account role.
 */
export type SessionContext = {
  user_id: string;
  active_location_id: string | null;
  role: "admin" | "staff";
  first_name: string | null;
  last_name: string | null;
  locations: {
    id: string;
    name: string;
    address: string | null;
    role: "admin" | "staff";
    archived: boolean;
  }[];
};

/**
 * `sort_order` is nullable in the schema (a bare column default, not a
 * NOT NULL constraint) but every write path here always supplies a
 * number — narrowed back to `number` so callers don't need to guard a
 * case that doesn't happen in practice.
 */
export type Category = Omit<Tables<"categories">, "sort_order"> & {
  sort_order: number;
};

export type MenuItem = Omit<Tables<"menu_items">, "available_quantity"> & {
  /** Same nullable-in-schema, always-populated-in-practice case as Category.sort_order. */
  available_quantity: number;
  // Joined data
  category?: Category;
};

export type Modifier = Tables<"modifiers"> & {
  // Joined data
  options?: ModifierOption[];
};

export type ModifierOption = Tables<"modifier_options">;

// ─── Costing ───────────────────────────────────────────────────────

export type IngredientUnit = "g" | "ml" | "unidad";

export type Ingredient = Omit<Tables<"ingredients">, "unit"> & {
  unit: IngredientUnit;
};

export type RecipeItem = Tables<"recipe_items"> & {
  // Joined data
  ingredient?: Ingredient;
};

export type Table = Omit<Tables<"tables">, "sort_order"> & {
  /** Same nullable-in-schema, always-populated-in-practice case as Category.sort_order. */
  sort_order: number;
};

export type OrderStatus =
  | "draft"
  | "parked"
  | "completed"
  | "cancelled"
  | "refunded";
export type PaymentMethod = "card" | "cash" | "sinpe";

/**
 * How an order is served. Until 00034 this was only inferred from
 * `table_id` being null, which could not express a table order with no
 * table assigned (bar seating) and quietly turned into "takeaway" when
 * an admin deleted the table. `table` is what the servicio is charged
 * on — see `orders.service_charge_rate`.
 */
export type ServiceType = "takeaway" | "table";

/**
 * How a checkout discount was keyed in. The client sends the type and the
 * raw value ("percent", 10); `complete_order` derives the colón figure, so
 * a tampered client cannot dictate what comes off the till.
 */
export type DiscountType = "percent" | "amount";

export type LocationSettings = Tables<"location_settings">;

// ─── Shifts & cash drawer ──────────────────────────────────────────

export type ShiftStatus = "open" | "closed";
export type CashMovementType = "paid_in" | "paid_out";

/** CRC note and coin denominations, largest first — used by the close-shift counter. */
export const CRC_DENOMINATIONS = [
  20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25, 10, 5,
] as const;

/** Map of denomination → how many of that note/coin were counted. */
export type CountedBreakdown = Record<string, number>;

export type CashMovement = {
  id: string;
  type: CashMovementType;
  amount: number;
  reason: string;
  created_at: string;
  created_by_name: string | null;
};

/** Shape returned by the `shift_summary` / `close_shift` RPCs. */
export type ShiftSummary = {
  shift_id: string;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
  opened_by_name: string | null;
  closed_by_name: string | null;
  opening_float: number;
  cash_sales: number;
  cash_refunds: number;
  paid_in: number;
  paid_out: number;
  expected_cash: number;
  counted_cash: number | null;
  counted_breakdown: CountedBreakdown | null;
  cash_variance: number | null;
  /** Card and SINPE totals (00036): expected from orders, counted from the terminal batch / bank at close. */
  expected_card: number;
  counted_card: number | null;
  card_variance: number | null;
  expected_sinpe: number;
  counted_sinpe: number | null;
  sinpe_variance: number | null;
  closing_note: string | null;
  movements: CashMovement[];
  sales: {
    order_count: number;
    refund_count: number;
    void_count: number;
    gross_sales: number;
    net_sales: number;
    tax_amount: number;
    tip_amount: number;
    /** IVA-inclusive gross servicio (00034) — inside net_sales/tax_amount above, reported here too because it's usually owed onward. */
    service_charge: number;
    discount_amount: number;
    refund_total: number;
    by_payment_method: Record<string, number>;
  };
};

/** Row shape returned by the `recent_shifts` RPC. */
export type ShiftListItem = {
  id: string;
  status: ShiftStatus;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  expected_cash: number | null;
  counted_cash: number | null;
  cash_variance: number | null;
  expected_card: number | null;
  counted_card: number | null;
  card_variance: number | null;
  expected_sinpe: number | null;
  counted_sinpe: number | null;
  sinpe_variance: number | null;
  closing_note: string | null;
  opened_by_name: string | null;
  closed_by_name: string | null;
  gross_sales: number;
  order_count: number;
};

// ─── Reporting ─────────────────────────────────────────────────────

/**
 * Shape returned by the `sales_summary` RPC (all aggregation done in SQL).
 *
 * Every `revenue`/`net` field here is on ONE basis: ex-IVA and net of
 * discount, the same basis as `net_sales`. That is what rev 2 of the RPC
 * (supabase/migrations/00033) fixed — the breakdowns used to report
 * IVA-inclusive list prices, so they reconciled to nothing. `gross_*`
 * fields keep the old list-price figure beside it.
 *
 * A sale is counted in the period it was RUNG UP, a refund in the period
 * the money was PAID BACK (`orders.refunded_at`, 00032), so a closed
 * period's report no longer changes when something is refunded later.
 */
export type SalesSummary = {
  order_count: number;
  refund_count: number;
  void_count: number;
  /** What customers paid, including IVA and tips. */
  gross_sales: number;
  /** Ex-IVA, discount-net sales — the real revenue line. */
  net_sales: number;
  /** `net_sales` less the ex-IVA value of everything refunded in the period. */
  net_sales_after_refunds: number;
  tax_amount: number;
  /** Reported separately: a tip is owed to staff, not shop revenue. */
  tip_amount: number;
  /**
   * The IVA-inclusive servicio (00034). Unlike a tip, it IS taxable
   * revenue and sits inside `net_sales`/`tax_amount`/`average_ticket_net`
   * above — reported on its own line because it is usually owed onward.
   */
  service_charge: number;
  discount_amount: number;
  refund_total: number;
  items_sold: number;
  /** Tip- and IVA-inclusive. Kept for existing callers. */
  average_ticket: number;
  /** IVA-inclusive but ex-tip — the like-for-like companion to net_sales. */
  average_ticket_net: number;
  /** Days in the range that rang up at least one sale. */
  operating_days: number;
  basket: { avg_items_per_order: number; avg_lines_per_order: number };
  /** The immediately preceding window of equal length, for deltas. */
  previous_period: {
    order_count: number;
    net_sales: number;
    gross_sales: number;
    items_sold: number;
    average_ticket_net: number;
    /** Same length and gap-filling as `by_day`, so index i pairs with index i. */
    by_day: { date: string; net: number }[];
  };
  by_payment_method: { method: PaymentMethod; total: number; count: number }[];
  by_day: { date: string; gross: number; net: number; orders: number }[];
  /** Gap-filled 0–23. `avg_*` are per operating day, not range totals. */
  by_hour: {
    hour: number;
    orders: number;
    gross: number;
    net: number;
    avg_orders: number;
    avg_net: number;
  }[];
  /** Gap-filled 1–7, ISO day-of-week (1 = Monday). */
  by_weekday: { dow: number; orders: number; net: number; days: number; avg_net: number }[];
  by_category: { name: string; quantity: number; revenue: number; gross_revenue: number }[];
  by_staff: { name: string; orders: number; net: number; tips: number; gross: number }[];
  top_items: { name: string; quantity: number; revenue: number; gross_revenue: number }[];
  /** Attach counts only — extra_price is already inside order_items.unit_price. */
  by_modifier: { name: string; quantity: number }[];
  by_discount_reason: { reason: string; count: number; total: number }[];
  by_refund_reason: { reason: string; count: number; total: number }[];
  /** On the menu, orderable, and nobody bought one in the period. */
  never_sold: { name: string; price: number }[];
};

/**
 * `shift_id`: set by complete_order at payment time — the shift whose
 * drawer took the money.
 *
 * `discount_amount`: money taken off at checkout, tax included.
 * `subtotal`/`tax_amount` are already net of it (complete_order re-splits
 * the discounted gross), so this is a record of what was given away, not
 * a term to subtract: total_amount = subtotal + tax_amount + tip_amount.
 *
 * `discount_reason`: required whenever discount_amount > 0 — enforced by
 * complete_order.
 *
 * Offline-sync columns (supabase/migrations/00019_offline_sync.sql):
 * `client_uuid` is the idempotency key set by sync_offline_order /
 * sync_offline_payment (null for an order created online); `offline_ref`
 * is the "OFF-A7F3" printed on the provisional receipt, kept for matching
 * after sync; `occurred_at` is when the sale actually happened per the
 * client's reported age, NOT when this row was written; `client_charge`
 * and `sync_warnings` are typed loosely (jsonb in the schema) since
 * nothing live reads their shape beyond length/presence checks.
 */
export type Order = Omit<
  Tables<"orders">,
  "status" | "payment_method" | "client_charge" | "sync_warnings" | "service_type"
> & {
  status: OrderStatus;
  payment_method: PaymentMethod | null;
  service_type: ServiceType;
  client_charge?: Record<string, unknown> | null;
  sync_warnings?: unknown[] | null;
  // Joined data
  order_items?: OrderItem[];
  table?: { name: string } | null;
};

export type OrderItem = Tables<"order_items"> & {
  // Joined data
  menu_item?: MenuItem;
  modifiers?: OrderItemModifier[];
};

export type OrderItemModifier = Tables<"order_item_modifiers">;

// Client-side cart types (not stored in DB directly)
export type CartItem = {
  cartId: string; // unique client-side ID
  menuItem: MenuItem;
  quantity: number;
  selectedModifiers: SelectedModifier[];
  /**
   * Free-text prep instruction for whoever makes the drink ("sin azúcar").
   * Every order RPC already reads `items[]->>'notes'` and stores it on
   * order_items.notes — see supabase/migrations/00005, 00009, 00013, 00019.
   */
  notes?: string;
  /**
   * Set while editing an order already sent to the Counter: this line is
   * that order's `orderItemId`, and it keeps the price it was taken at.
   * Changing its modifiers drops this, which makes it a new line.
   */
  saved?: { orderItemId: string; unitPrice: number };
};

export type SelectedModifier = {
  modifierId: string;
  modifierName: string;
  option: ModifierOption;
};

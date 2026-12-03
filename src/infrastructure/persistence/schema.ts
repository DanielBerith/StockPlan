import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    changes: text("changes").notNull(),
    actor: text("actor").notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (t) => [index("ix_audit_entries_entity").on(t.entityType, t.entityId), index("ix_audit_entries_occurred_at").on(t.occurredAt)],
);

export const suppliers = sqliteTable(
  "suppliers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_suppliers_code").on(t.code)],
);

export const items = sqliteTable(
  "items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    unitCost: real("unit_cost").notNull(),
    leadTimeDays: integer("lead_time_days").notNull(),
    minimumOrder: integer("minimum_order").notNull(),
    orderMultiple: integer("order_multiple").notNull(),
    usageDays: integer("usage_days").notNull(),
    coverDays: integer("cover_days").notNull(),
    serviceLevel: integer("service_level").notNull(),
    fixedSafetyStock: integer("fixed_safety_stock"),
    onHand: integer("on_hand").notNull(),
    isLow: integer("is_low", { mode: "boolean" }).notNull(),
    isOut: integer("is_out", { mode: "boolean" }).notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("ux_items_code").on(t.code), index("ix_items_supplier").on(t.supplierId)],
);

export const purchaseOrders = sqliteTable(
  "purchase_orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    number: text("number").notNull(),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    status: text("status").notNull(),
    orderedOn: text("ordered_on").notNull(),
    promisedOn: text("promised_on").notNull(),
    expectedOn: text("expected_on").notNull(),
    completedOn: text("completed_on"),
    overdueReported: integer("overdue_reported", { mode: "boolean" }).notNull(),
    closeReason: text("close_reason"),
    orderedBy: text("ordered_by").notNull(),
  },
  (t) => [
    uniqueIndex("ux_purchase_orders_number").on(t.number),
    index("ix_purchase_orders_supplier").on(t.supplierId),
    index("ix_purchase_orders_status_expected").on(t.status, t.expectedOn),
  ],
);

export const purchaseOrderLines = sqliteTable(
  "purchase_order_lines",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: integer("order_id")
      .notNull()
      .references(() => purchaseOrders.id),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    quantity: integer("quantity").notNull(),
    unitCost: real("unit_cost").notNull(),
    received: integer("received").notNull(),
  },
  (t) => [uniqueIndex("ux_purchase_order_lines_order_item").on(t.orderId, t.itemId), index("ix_purchase_order_lines_item").on(t.itemId)],
);

export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    version: integer("version").notNull(),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    kind: text("kind").notNull(),
    quantity: integer("quantity").notNull(),
    balance: integer("balance").notNull(),
    note: text("note"),
    orderId: integer("order_id").references(() => purchaseOrders.id),
    date: text("date").notNull(),
    reversalOf: integer("reversal_of"),
    isReversed: integer("is_reversed", { mode: "boolean" }).notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [index("ix_stock_movements_item_date").on(t.itemId, t.date), index("ix_stock_movements_order").on(t.orderId)],
);

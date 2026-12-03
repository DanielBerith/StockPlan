import { Item } from "../../domain/items/item.js";
import { StockMovement, type MovementKind } from "../../domain/items/stock-movement.js";
import { OrderLine, PurchaseOrder, type OrderStatus } from "../../domain/orders/purchase-order.js";
import { Supplier } from "../../domain/suppliers/supplier.js";
import type { AggregateMapping, ChildMapping } from "./change-tracker.js";
import { items, purchaseOrderLines, purchaseOrders, stockMovements, suppliers } from "./schema.js";

export const supplierMapping: AggregateMapping<Supplier> = {
  entityType: "Supplier",
  table: suppliers,
  row: (supplier) => {
    const { id: _id, version: _version, ...s } = supplier.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restoreSupplier(row: typeof suppliers.$inferSelect): Supplier {
  return Supplier.restore({ ...row, createdAt: new Date(row.createdAt) });
}

export const itemMapping: AggregateMapping<Item> = {
  entityType: "Item",
  table: items,
  row: (item) => {
    const { id: _id, version: _version, ...s } = item.state;
    return { ...s, createdAt: s.createdAt.toISOString() };
  },
};

export function restoreItem(row: typeof items.$inferSelect): Item {
  return Item.restore({ ...row, createdAt: new Date(row.createdAt) });
}

export const movementMapping: AggregateMapping<StockMovement> = {
  entityType: "StockMovement",
  table: stockMovements,
  row: (movement) => {
    const { id: _id, version: _version, ...s } = movement.state;
    return { ...s, recordedAt: s.recordedAt.toISOString() };
  },
};

export function restoreMovement(row: typeof stockMovements.$inferSelect): StockMovement {
  return StockMovement.restore({ ...row, kind: row.kind as MovementKind, recordedAt: new Date(row.recordedAt) });
}

const lineMapping: ChildMapping<PurchaseOrder> = {
  entityType: "PurchaseOrderLine",
  table: purchaseOrderLines,
  rows: (order) => order.lines.map((line) => ({ entity: line, row: { orderId: order.id, ...line.state } })),
};

export const orderMapping: AggregateMapping<PurchaseOrder> = {
  entityType: "PurchaseOrder",
  table: purchaseOrders,
  row: (order) => {
    const { id: _id, version: _version, ...s } = order.state;
    return s;
  },
  children: [lineMapping],
};

export function restoreOrder(
  row: typeof purchaseOrders.$inferSelect,
  lines: readonly (typeof purchaseOrderLines.$inferSelect)[],
): PurchaseOrder {
  return PurchaseOrder.restore(
    { ...row, status: row.status as OrderStatus },
    lines.map(({ id, orderId: _order, ...line }) => new OrderLine(id, line)),
  );
}

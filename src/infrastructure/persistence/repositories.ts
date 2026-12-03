import { and, asc, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type {
  ItemFilter,
  ItemRepository,
  MovementFilter,
  MovementRepository,
  OrderFilter,
  OrderRepository,
  Repositories,
  SupplierFilter,
  SupplierRepository,
} from "../../application/repositories.js";
import type { DateOnly } from "../../domain/common/dates.js";
import type { AggregateRoot } from "../../domain/common/entity.js";
import type { Item } from "../../domain/items/item.js";
import type { MonthTotal } from "../../domain/items/stock-history.js";
import type { StockMovement } from "../../domain/items/stock-movement.js";
import type { Delivery } from "../../domain/orders/delivery-performance.js";
import { OpenStatuses, type PurchaseOrder } from "../../domain/orders/purchase-order.js";
import type { Arrival } from "../../domain/planning/projection.js";
import type { Issued } from "../../domain/planning/usage.js";
import type { Supplier } from "../../domain/suppliers/supplier.js";
import { SqliteAuditRepository } from "./audit-repository.js";
import {
  itemMapping,
  movementMapping,
  orderMapping,
  restoreItem,
  restoreMovement,
  restoreOrder,
  restoreSupplier,
  supplierMapping,
} from "./mappings.js";
import { allOf, contains, countRows, groupBy, Repository } from "./repository.js";
import { items, purchaseOrderLines, purchaseOrders, stockMovements, suppliers } from "./schema.js";
import type { RepositoryContext } from "./unit-of-work.js";

function byId<A extends AggregateRoot>(aggregates: readonly A[]): Map<number, A> {
  return new Map(aggregates.map((a) => [a.id, a]));
}

export class SqliteSupplierRepository extends Repository<Supplier> implements SupplierRepository {
  protected readonly mapping = supplierMapping;

  get(id: number): Supplier | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Supplier> {
    return byId(
      this.#restore(
        this.db
          .select()
          .from(suppliers)
          .where(inArray(suppliers.id, [...new Set(ids)]))
          .all(),
      ),
    );
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, suppliers, eq(suppliers.code, code)) > 0;
  }

  list(filter: SupplierFilter): Paged<Supplier> {
    const s = suppliers;
    const condition = allOf([
      filter.search ? or(contains(s.code, filter.search), contains(s.name, filter.search)) : undefined,
      filter.isActive === undefined ? undefined : eq(s.isActive, filter.isActive),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(s).where(condition).orderBy(asc(s.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, s, condition));
  }

  #restore(rows: readonly (typeof suppliers.$inferSelect)[]): Supplier[] {
    return rows.map((row) => this.loaded(row.id, () => restoreSupplier(row)));
  }
}

export class SqliteItemRepository extends Repository<Item> implements ItemRepository {
  protected readonly mapping = itemMapping;

  get(id: number): Item | undefined {
    return this.byIds([id]).get(id);
  }

  byIds(ids: readonly number[]): Map<number, Item> {
    return byId(
      this.#restore(
        this.db
          .select()
          .from(items)
          .where(inArray(items.id, [...new Set(ids)]))
          .all(),
      ),
    );
  }

  codeTaken(code: string): boolean {
    return countRows(this.db, items, eq(items.code, code)) > 0;
  }

  active(supplierId?: number): Item[] {
    const condition = and(eq(items.isActive, true), supplierId === undefined ? undefined : eq(items.supplierId, supplierId));
    return this.#restore(this.db.select().from(items).where(condition).orderBy(asc(items.code)).all());
  }

  inStock(): Item[] {
    return this.#restore(this.db.select().from(items).where(gt(items.onHand, 0)).orderBy(asc(items.code)).all());
  }

  list(filter: ItemFilter): Paged<Item> {
    const i = items;
    const condition = allOf([
      filter.search ? or(contains(i.code, filter.search), contains(i.name, filter.search)) : undefined,
      filter.supplierId === undefined ? undefined : eq(i.supplierId, filter.supplierId),
      filter.isActive === undefined ? undefined : eq(i.isActive, filter.isActive),
      filter.isLow === undefined ? undefined : eq(i.isLow, filter.isLow),
      filter.isOut === undefined ? undefined : eq(i.isOut, filter.isOut),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(i).where(condition).orderBy(asc(i.code)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, i, condition));
  }

  #restore(rows: readonly (typeof items.$inferSelect)[]): Item[] {
    return rows.map((row) => this.loaded(row.id, () => restoreItem(row)));
  }
}

export class SqliteMovementRepository extends Repository<StockMovement> implements MovementRepository {
  protected readonly mapping = movementMapping;

  get(id: number): StockMovement | undefined {
    return this.#restore(this.db.select().from(stockMovements).where(eq(stockMovements.id, id)).all())[0];
  }

  list(filter: MovementFilter): Paged<StockMovement> {
    const m = stockMovements;
    const condition = allOf([
      filter.itemId === undefined ? undefined : eq(m.itemId, filter.itemId),
      filter.orderId === undefined ? undefined : eq(m.orderId, filter.orderId),
      filter.kind === undefined ? undefined : eq(m.kind, filter.kind),
      filter.from === undefined ? undefined : gte(m.date, filter.from),
      filter.to === undefined ? undefined : lte(m.date, filter.to),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(m).where(condition).orderBy(desc(m.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, m, condition));
  }

  issued(itemIds: readonly number[], from: DateOnly): Map<number, Issued[]> {
    const m = stockMovements;
    const rows = this.db
      .select({ itemId: m.itemId, date: m.date, quantity: sql<number>`-sum(${m.quantity})` })
      .from(m)
      .where(and(inArray(m.itemId, [...itemIds]), gte(m.date, from), realIssue()))
      .groupBy(m.itemId, m.date)
      .all();
    return groupBy(rows, (row) => row.itemId);
  }

  lastIssued(itemIds: readonly number[]): Map<number, DateOnly> {
    const m = stockMovements;
    const rows = this.db
      .select({ itemId: m.itemId, date: sql<string>`max(${m.date})` })
      .from(m)
      .where(and(inArray(m.itemId, [...itemIds]), realIssue()))
      .groupBy(m.itemId)
      .all();
    return new Map(rows.map((row) => [row.itemId, row.date]));
  }

  monthTotals(itemId: number): MonthTotal[] {
    const m = stockMovements;
    const month = sql<string>`substr(${m.date}, 1, 7)`;
    return this.db
      .select({ month, kind: sql<MonthTotal["kind"]>`${m.kind}`, quantity: sql<number>`sum(${m.quantity})` })
      .from(m)
      .where(eq(m.itemId, itemId))
      .groupBy(month, m.kind)
      .all();
  }

  #restore(rows: readonly (typeof stockMovements.$inferSelect)[]): StockMovement[] {
    return rows.map((row) => this.loaded(row.id, () => restoreMovement(row)));
  }
}

export class SqliteOrderRepository extends Repository<PurchaseOrder> implements OrderRepository {
  protected readonly mapping = orderMapping;

  get(id: number): PurchaseOrder | undefined {
    return this.#restore(this.db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).all())[0];
  }

  count(): number {
    return countRows(this.db, purchaseOrders, undefined);
  }

  list(filter: OrderFilter): Paged<PurchaseOrder> {
    const o = purchaseOrders;
    const condition = allOf([
      filter.supplierId === undefined ? undefined : eq(o.supplierId, filter.supplierId),
      filter.status === undefined ? undefined : eq(o.status, filter.status),
      filter.itemId === undefined ? undefined : this.#has(filter.itemId),
      filter.overdueOn === undefined ? undefined : lateOn(filter.overdueOn),
    ]);
    const { page, size, offset } = pageWindow(filter);
    const rows = this.db.select().from(o).where(condition).orderBy(desc(o.id)).limit(size).offset(offset).all();
    return paged(this.#restore(rows), page, size, countRows(this.db, o, condition));
  }

  overdue(today: DateOnly): PurchaseOrder[] {
    const rows = this.db.select().from(purchaseOrders).where(lateOn(today)).orderBy(asc(purchaseOrders.expectedOn), asc(purchaseOrders.id));
    return this.#restore(rows.all());
  }

  arrivals(itemIds: readonly number[]): Map<number, Arrival[]> {
    const [o, l] = [purchaseOrders, purchaseOrderLines];
    const rows = this.db
      .select({ itemId: l.itemId, expectedOn: o.expectedOn, quantity: sql<number>`${l.quantity} - ${l.received}` })
      .from(l)
      .innerJoin(o, eq(o.id, l.orderId))
      .where(and(inArray(l.itemId, [...itemIds]), inArray(o.status, [...OpenStatuses]), gt(l.quantity, l.received)))
      .orderBy(asc(o.expectedOn), asc(o.id))
      .all();
    return groupBy(rows, (row) => row.itemId);
  }

  deliveries(supplierId: number, from: DateOnly, to: DateOnly): Delivery[] {
    const o = purchaseOrders;
    const completedOn = sql<string>`${o.completedOn}`;
    return this.db
      .select({ orderedOn: o.orderedOn, promisedOn: o.promisedOn, completedOn })
      .from(o)
      .where(and(eq(o.supplierId, supplierId), isNotNull(o.completedOn), gte(o.completedOn, from), lte(o.completedOn, to)))
      .all();
  }

  #has(itemId: number): SQL {
    const l = purchaseOrderLines;
    const lines = this.db
      .select({ one: sql`1` })
      .from(l)
      .where(and(eq(l.orderId, purchaseOrders.id), eq(l.itemId, itemId)));
    return exists(lines);
  }

  #restore(rows: readonly (typeof purchaseOrders.$inferSelect)[]): PurchaseOrder[] {
    const l = purchaseOrderLines;
    const ids = rows.map((row) => row.id);
    const lines = groupBy(this.db.select().from(l).where(inArray(l.orderId, ids)).orderBy(asc(l.id)).all(), (row) => row.orderId);
    return rows.map((row) => this.loaded(row.id, () => restoreOrder(row, lines.get(row.id) ?? [])));
  }
}

/** Issues that were not taken back. */
function realIssue(): SQL | undefined {
  const m = stockMovements;
  return and(eq(m.kind, "Issue"), eq(m.isReversed, false), isNull(m.reversalOf));
}

function lateOn(date: DateOnly): SQL | undefined {
  return and(inArray(purchaseOrders.status, [...OpenStatuses]), lt(purchaseOrders.expectedOn, date));
}

export function createRepositories(context: RepositoryContext): Repositories {
  return {
    suppliers: new SqliteSupplierRepository(context),
    items: new SqliteItemRepository(context),
    movements: new SqliteMovementRepository(context),
    orders: new SqliteOrderRepository(context),
    audit: new SqliteAuditRepository(context.db),
  };
}

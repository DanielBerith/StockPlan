import type { DateOnly } from "../domain/common/dates.js";
import { NotFoundError } from "../domain/common/errors.js";
import type { Item } from "../domain/items/item.js";
import type { MonthTotal } from "../domain/items/stock-history.js";
import type { MovementKind, StockMovement } from "../domain/items/stock-movement.js";
import type { Delivery } from "../domain/orders/delivery-performance.js";
import type { OrderStatus, PurchaseOrder } from "../domain/orders/purchase-order.js";
import type { Arrival } from "../domain/planning/projection.js";
import type { Issued } from "../domain/planning/usage.js";
import type { Supplier } from "../domain/suppliers/supplier.js";
import type { AuditRepositories } from "./audit/audit-service.js";
import type { PageRequest, Paged } from "./common/paging.js";
import type { UnitOfWork } from "./common/ports.js";

export interface SupplierFilter extends PageRequest {
  search?: string | undefined;
  isActive?: boolean | undefined;
}

export interface SupplierRepository {
  get(id: number): Supplier | undefined;
  byIds(ids: readonly number[]): Map<number, Supplier>;
  codeTaken(code: string): boolean;
  list(filter: SupplierFilter): Paged<Supplier>;
  add(supplier: Supplier): Supplier;
}

export interface ItemFilter extends PageRequest {
  search?: string | undefined;
  supplierId?: number | undefined;
  isActive?: boolean | undefined;
  isLow?: boolean | undefined;
  isOut?: boolean | undefined;
}

export interface ItemRepository {
  get(id: number): Item | undefined;
  byIds(ids: readonly number[]): Map<number, Item>;
  codeTaken(code: string): boolean;
  list(filter: ItemFilter): Paged<Item>;
  active(supplierId?: number): Item[];
  inStock(): Item[];
  add(item: Item): Item;
}

export interface MovementFilter extends PageRequest {
  itemId?: number | undefined;
  orderId?: number | undefined;
  kind?: MovementKind | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
}

export interface MovementRepository {
  get(id: number): StockMovement | undefined;
  list(filter: MovementFilter): Paged<StockMovement>;
  /** What was issued per day since a date, leaving out reversed issues, by item. */
  issued(itemIds: readonly number[], from: DateOnly): Map<number, Issued[]>;
  lastIssued(itemIds: readonly number[]): Map<number, DateOnly>;
  /** Net quantity per month and kind. */
  monthTotals(itemId: number): MonthTotal[];
  add(movement: StockMovement): StockMovement;
}

export interface OrderFilter extends PageRequest {
  supplierId?: number | undefined;
  itemId?: number | undefined;
  status?: OrderStatus | undefined;
  /** Only open orders that were expected before this date. */
  overdueOn?: DateOnly | undefined;
}

export interface OrderRepository {
  get(id: number): PurchaseOrder | undefined;
  count(): number;
  list(filter: OrderFilter): Paged<PurchaseOrder>;
  overdue(today: DateOnly): PurchaseOrder[];
  /** What open orders still have to bring, by item. */
  arrivals(itemIds: readonly number[]): Map<number, Arrival[]>;
  deliveries(supplierId: number, from: DateOnly, to: DateOnly): Delivery[];
  add(order: PurchaseOrder): PurchaseOrder;
}

export interface Repositories extends AuditRepositories {
  suppliers: SupplierRepository;
  items: ItemRepository;
  movements: MovementRepository;
  orders: OrderRepository;
}

export type AppUnitOfWork = UnitOfWork<Repositories>;

export function found<T>(value: T | undefined, entityName: string, key: number | string): T {
  if (value === undefined) {
    throw new NotFoundError(entityName, key);
  }
  return value;
}

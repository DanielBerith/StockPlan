import { z } from "zod";
import { addDays, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { BusinessRuleError } from "../../domain/common/errors.js";
import { round, sumBy } from "../../domain/common/numbers.js";
import { Item } from "../../domain/items/item.js";
import { projectStock, type Projection } from "../../domain/planning/projection.js";
import type { Replenishment } from "../../domain/planning/replenishment.js";
import { pageOf, type Paged } from "../common/paging.js";
import { id, integer, list, object, pagingShape, parse, query } from "../common/validation.js";
import { itemsOf, orderDto, placeOrder, type OrderDto } from "../orders/order-service.js";
import { found, type AppUnitOfWork } from "../repositories.js";
import { plansFor, refreshItems } from "./stock-planning.js";

const suggestionQuery = z.object({ supplierId: query.id(), ...pagingShape });

const convertRequest = object({
  lines: list(object({ itemId: id(), quantity: integer(1, Item.MaxQuantity).optional() }), { min: 1, max: 100, noun: "lines" }),
});

const idleQuery = z.object({ days: query.integer(1, 1_825), ...pagingShape });

const projectionQuery = z.object({ days: query.integer(1, 180) });

export interface SuggestionDto extends Replenishment {
  itemId: number;
  itemCode: string;
  itemName: string;
  supplierId: number;
  supplierCode: string;
  cost: number;
}

export interface ProjectionDto extends Projection {
  itemId: number;
  averageUsage: number;
  reorderPoint: number;
}

export interface IdleStockDto {
  itemId: number;
  itemCode: string;
  onHand: number;
  value: number;
  lastIssuedOn: DateOnly | null;
}

export interface StockCheckDto {
  date: DateOnly;
  items: number;
  low: number;
  out: number;
  overdueOrders: number;
}

export interface StockValueDto {
  items: number;
  low: number;
  out: number;
  value: number;
  onOrder: number;
  suppliers: { supplierId: number; supplierCode: string; items: number; value: number }[];
}

export class PlanningService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  /** Items to order now, those that run out first at the top. */
  suggestions(input: unknown): Paged<SuggestionDto> {
    const { supplierId, ...page } = parse(suggestionQuery, input);
    return this.#uow.read((tx) => {
      const items = tx.items.active(supplierId);
      const suppliers = tx.suppliers.byIds(items.map((item) => item.state.supplierId));
      const plans = plansFor(tx, items);
      const suggestions = items.flatMap((item): SuggestionDto[] => {
        const plan = plans.get(item.id);
        const { name, supplierId, unitCost } = item.state;
        return plan && plan.suggested > 0
          ? [
              {
                itemId: item.id,
                itemCode: item.code,
                itemName: name,
                supplierId,
                supplierCode: suppliers.get(supplierId)?.code ?? "",
                ...plan,
                cost: round(plan.suggested * unitCost),
              },
            ]
          : [];
      });
      suggestions.sort((a, b) => (a.daysOfStock ?? Infinity) - (b.daysOfStock ?? Infinity) || a.itemCode.localeCompare(b.itemCode));
      return pageOf(suggestions, page);
    });
  }

  /** Turns suggestions into one purchase order per supplier, at the suggested quantity unless another is given. */
  order(actor: string, input: unknown): Promise<OrderDto[]> {
    const { lines } = parse(convertRequest, input);
    return this.#uow.write(actor, (tx) => {
      const items = tx.items.byIds(lines.map((line) => line.itemId));
      const plans = plansFor(tx, [...items.values()]);
      const ordered = lines.map(({ itemId, quantity }) => {
        const item = found(items.get(itemId), "Item", itemId);
        const suggested = plans.get(itemId)?.suggested ?? 0;
        if (suggested === 0) {
          throw new BusinessRuleError("nothing_suggested", `Item ${item.code} is above its reorder point.`);
        }
        return { itemId, quantity: quantity ?? suggested, supplierId: item.state.supplierId };
      });
      const orders = [...Map.groupBy(ordered, (line) => line.supplierId)].map(([supplierId, ofSupplier]) => {
        const order = placeOrder(tx, supplierId, ofSupplier);
        refreshItems(tx, itemsOf(tx, order));
        return order;
      });
      return orders.map((order) => orderDto(tx, order));
    });
  }

  /** Expected stock of an item over the coming days. */
  projection(itemId: number, input: unknown): ProjectionDto {
    const { days = 60 } = parse(projectionQuery, input);
    return this.#uow.read((tx) => {
      const item = found(tx.items.get(itemId), "Item", itemId);
      const { averageUsage = 0, reorderPoint = 0 } = plansFor(tx, [item]).get(itemId) ?? {};
      const arrivals = tx.orders.arrivals([itemId]).get(itemId) ?? [];
      const projection = projectStock(item.state.onHand, averageUsage, arrivals, dateOf(tx.now), days);
      return { itemId, averageUsage, reorderPoint, ...projection };
    });
  }

  /** Stock that nobody used for a number of days, the most valuable first. */
  idleStock(input: unknown): Paged<IdleStockDto> {
    const { days = 90, ...page } = parse(idleQuery, input);
    return this.#uow.read((tx) => {
      const since = addDays(dateOf(tx.now), -days);
      const items = tx.items.inStock().filter((item) => dateOf(item.state.createdAt) <= since);
      const lastIssued = tx.movements.lastIssued(items.map((item) => item.id));
      const idle = items.flatMap((item): IdleStockDto[] => {
        const lastIssuedOn = lastIssued.get(item.id) ?? null;
        const { onHand, unitCost } = item.state;
        const value = round(onHand * unitCost);
        return lastIssuedOn !== null && lastIssuedOn > since ? [] : [{ itemId: item.id, itemCode: item.code, onHand, value, lastIssuedOn }];
      });
      return pageOf(
        idle.sort((a, b) => b.value - a.value),
        page,
      );
    });
  }

  /** Finds items that got low as usage changed, and orders that are late. Running it again reports nothing new. */
  check(actor: string): Promise<StockCheckDto> {
    return this.#uow.write(actor, (tx) => {
      const items = tx.items.active();
      refreshItems(tx, items);
      const overdue = tx.orders.overdue(dateOf(tx.now));
      overdue.forEach((order) => order.reportOverdue(tx.now));
      return { date: dateOf(tx.now), items: items.length, ...levels(items), overdueOrders: overdue.length };
    });
  }

  /** What the stock is worth at the current unit cost, in total and per supplier. */
  stockValue(): StockValueDto {
    return this.#uow.read((tx) => {
      const items = tx.items.active();
      const arrivals = tx.orders.arrivals(items.map((item) => item.id));
      const suppliers = tx.suppliers.byIds(items.map((item) => item.state.supplierId));
      const value = (ofItems: readonly Item[]) => sumBy(ofItems, ({ state }) => state.onHand * state.unitCost);
      const bySupplier = Map.groupBy(items, (item) => item.state.supplierId);
      return {
        items: items.length,
        ...levels(items),
        value: value(items),
        onOrder: sumBy(items, (item) => sumBy(arrivals.get(item.id) ?? [], (a) => a.quantity) * item.state.unitCost),
        suppliers: [...bySupplier]
          .map(([supplierId, ofSupplier]) => ({
            supplierId,
            supplierCode: suppliers.get(supplierId)?.code ?? "",
            items: ofSupplier.length,
            value: value(ofSupplier),
          }))
          .sort((a, b) => b.value - a.value),
      };
    });
  }
}

function levels(items: readonly Item[]): { low: number; out: number } {
  return { low: items.filter((item) => item.state.isLow).length, out: items.filter((item) => item.state.isOut).length };
}

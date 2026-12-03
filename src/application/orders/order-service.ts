import { z } from "zod";
import { addDays, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { BusinessRuleError } from "../../domain/common/errors.js";
import { Item } from "../../domain/items/item.js";
import {
  OrderStatuses,
  PurchaseOrder,
  type LineState,
  type OrderedItem,
  type OrderState,
  type Received,
} from "../../domain/orders/purchase-order.js";
import { mapPage, type Paged } from "../common/paging.js";
import { date, id, integer, list, object, pagingShape, parse, query, text } from "../common/validation.js";
import { moveStock } from "../items/stock-service.js";
import { refreshItems, type Tx } from "../planning/stock-planning.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const quantity = () => integer(1, Item.MaxQuantity);

const lineRequest = object({ itemId: id(), quantity: quantity() });

const orderRequest = object({ supplierId: id(), lines: list(lineRequest, { min: 1, max: PurchaseOrder.MaxLines, noun: "lines" }) });

const changeRequest = object({ lines: list(lineRequest, { min: 1, max: PurchaseOrder.MaxLines, noun: "lines" }) });

const receiveRequest = object({ lines: list(lineRequest, { min: 1, max: PurchaseOrder.MaxLines, noun: "lines" }).optional() });

const rescheduleRequest = object({ expectedOn: date() });

const reasonRequest = object({ reason: text(PurchaseOrder.ReasonMaxLength) });

const orderQuery = z.object({
  supplierId: query.id(),
  itemId: query.id(),
  status: query.oneOf(OrderStatuses),
  isOverdue: query.boolean(),
  ...pagingShape,
});

export interface OrderSummaryDto extends Omit<OrderState, "version" | "overdueReported"> {
  supplierCode: string;
  total: number;
  isOverdue: boolean;
}

export interface OrderDto extends OrderSummaryDto {
  lines: (LineState & { itemCode: string; outstanding: number })[];
}

export class OrderService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<OrderSummaryDto> {
    const { isOverdue, ...filter } = parse(orderQuery, input);
    return this.#uow.read((tx) => {
      const overdueOn = isOverdue ? dateOf(tx.now) : undefined;
      return mapPage(tx.orders.list({ ...filter, overdueOn }), (order) => summaryDto(tx, order));
    });
  }

  get(id: number): OrderDto {
    return this.#uow.read((tx) => orderDto(tx, found(tx.orders.get(id), "PurchaseOrder", id)));
  }

  place(actor: string, input: unknown): Promise<OrderDto> {
    const { supplierId, lines } = parse(orderRequest, input);
    return this.#uow.write(actor, (tx) => {
      const order = placeOrder(tx, supplierId, lines);
      refreshItems(tx, itemsOf(tx, order));
      return orderDto(tx, order);
    });
  }

  /** Replaces the lines before the first delivery. */
  change(actor: string, id: number, input: unknown): Promise<OrderDto> {
    const { lines } = parse(changeRequest, input);
    return this.#change(actor, id, (order, tx) => order.change(orderable(tx, order.state.supplierId, lines)));
  }

  /** Receives the given quantities, or everything still to come. */
  receive(actor: string, id: number, input: unknown): Promise<OrderDto> {
    const { lines } = parse(receiveRequest, input);
    return this.#change(actor, id, (order, tx) => {
      const deliveries = lines ?? order.outstanding();
      order.receive(deliveries, tx.now);
      for (const { itemId, quantity } of deliveries) {
        const item = found(tx.items.get(itemId), "Item", itemId);
        moveStock(tx, item, { itemId, kind: "Receipt", quantity, note: order.state.number, orderId: id });
      }
    });
  }

  reschedule(actor: string, id: number, input: unknown): Promise<OrderDto> {
    const { expectedOn } = parse(rescheduleRequest, input);
    return this.#change(actor, id, (order, tx) => order.reschedule(expectedOn, tx.now));
  }

  cancel(actor: string, id: number, input: unknown): Promise<OrderDto> {
    const { reason } = parse(reasonRequest, input);
    return this.#change(actor, id, (order) => order.cancel(reason));
  }

  close(actor: string, id: number, input: unknown): Promise<OrderDto> {
    const { reason } = parse(reasonRequest, input);
    return this.#change(actor, id, (order) => order.close(reason));
  }

  #change(actor: string, id: number, change: (order: PurchaseOrder, tx: Tx) => void): Promise<OrderDto> {
    return this.#uow.write(actor, (tx) => {
      const order = found(tx.orders.get(id), "PurchaseOrder", id);
      const before = itemsOf(tx, order);
      change(order, tx);
      refreshItems(tx, [...new Set([...before, ...itemsOf(tx, order)])]);
      return orderDto(tx, order);
    });
  }
}

/** Orders items from one supplier at their current cost, expected after the longest lead time among them. */
export function placeOrder(tx: Tx, supplierId: number, lines: readonly Received[]): PurchaseOrder {
  found(tx.suppliers.get(supplierId), "Supplier", supplierId).ensureActive();
  const ordered = orderable(tx, supplierId, lines);
  const items = tx.items.byIds(ordered.map((line) => line.itemId));
  const leadTime = Math.max(...[...items.values()].map((item) => item.state.leadTimeDays));
  const promisedOn: DateOnly = addDays(dateOf(tx.now), leadTime);
  return tx.orders.add(PurchaseOrder.place(tx.orders.count() + 1, supplierId, ordered, promisedOn, tx.actor, tx.now));
}

function orderable(tx: Tx, supplierId: number, lines: readonly Received[]): OrderedItem[] {
  const items = tx.items.byIds(lines.map((line) => line.itemId));
  return lines.map(({ itemId, quantity }) => {
    const item = found(items.get(itemId), "Item", itemId);
    if (item.state.supplierId !== supplierId) {
      throw new BusinessRuleError("other_supplier", `Item ${item.code} comes from another supplier.`);
    }
    item.ensureOrderable(quantity);
    return { itemId, quantity, unitCost: item.state.unitCost };
  });
}

export function itemsOf(tx: Tx, order: PurchaseOrder): Item[] {
  return [...tx.items.byIds(order.itemIds).values()];
}

function summaryDto(tx: Tx, order: PurchaseOrder): OrderSummaryDto {
  const { version: _version, overdueReported: _reported, ...state } = order.state;
  return {
    ...state,
    id: order.id,
    supplierCode: tx.suppliers.get(state.supplierId)?.code ?? "",
    total: order.total,
    isOverdue: order.isOverdue(dateOf(tx.now)),
  };
}

export function orderDto(tx: Tx, order: PurchaseOrder): OrderDto {
  const items = tx.items.byIds(order.itemIds);
  const lines = order.lines.map((line) => ({
    ...line.state,
    itemCode: items.get(line.state.itemId)?.code ?? "",
    outstanding: line.outstanding,
  }));
  return { ...summaryDto(tx, order), lines };
}

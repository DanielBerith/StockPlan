import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, Entity, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { round, sumBy } from "../common/numbers.js";
import { StatusTransitions } from "../common/status-transitions.js";

export const OrderStatuses = ["Ordered", "PartiallyReceived", "Received", "Closed", "Cancelled"] as const;
export type OrderStatus = (typeof OrderStatuses)[number];

export const OpenStatuses: readonly OrderStatus[] = ["Ordered", "PartiallyReceived"];

export interface OrderedItem {
  itemId: number;
  quantity: number;
  unitCost: number;
}

export interface LineState extends OrderedItem {
  received: number;
}

export interface Received {
  itemId: number;
  quantity: number;
}

export interface OrderState {
  id: number;
  version: number;
  number: string;
  supplierId: number;
  status: OrderStatus;
  orderedOn: DateOnly;
  /** When the supplier should have delivered by its lead time. */
  promisedOn: DateOnly;
  expectedOn: DateOnly;
  completedOn: DateOnly | null;
  overdueReported: boolean;
  closeReason: string | null;
  orderedBy: string;
}

export interface PurchaseOrderOverdue extends DomainEvent {
  readonly type: "PurchaseOrderOverdue";
  readonly orderId: number;
  readonly orderNumber: string;
  readonly supplierId: number;
  readonly expectedOn: DateOnly;
}

export class OrderLine extends Entity {
  #state: LineState;

  constructor(id: number, state: LineState) {
    super(id);
    this.#state = state;
  }

  get state(): Readonly<LineState> {
    return this.#state;
  }

  get outstanding(): number {
    return this.#state.quantity - this.#state.received;
  }

  change(quantity: number, unitCost: number): void {
    this.#state = { ...this.#state, quantity, unitCost };
  }

  receive(quantity: number): void {
    this.#state = { ...this.#state, received: this.#state.received + quantity };
  }
}

export class PurchaseOrder extends AggregateRoot {
  static readonly MaxLines = 100;
  static readonly ReasonMaxLength = 200;
  static readonly Transitions = new StatusTransitions<OrderStatus>("Purchase order", OrderStatuses)
    .allow("Ordered", "PartiallyReceived", "Received", "Cancelled")
    .allow("PartiallyReceived", "Ordered", "PartiallyReceived", "Received", "Closed")
    .allow("Received", "Ordered", "PartiallyReceived");

  readonly state: Readonly<OrderState>;
  readonly #state: OrderState;
  #lines: readonly OrderLine[];

  private constructor(state: OrderState, lines: readonly OrderLine[]) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
    this.#lines = lines;
  }

  static place(
    sequence: number,
    supplierId: number,
    items: readonly OrderedItem[],
    promisedOn: DateOnly,
    actor: string,
    now: Date,
  ): PurchaseOrder {
    checkLines(items);
    return new PurchaseOrder(
      {
        id: 0,
        version: 0,
        number: `PO-${String(sequence).padStart(6, "0")}`,
        supplierId,
        status: "Ordered",
        orderedOn: dateOf(now),
        promisedOn,
        expectedOn: promisedOn,
        completedOn: null,
        overdueReported: false,
        closeReason: null,
        orderedBy: actor,
      },
      items.map(newLine),
    );
  }

  static restore(state: OrderState, lines: readonly OrderLine[]): PurchaseOrder {
    return new PurchaseOrder(state, lines);
  }

  get lines(): readonly OrderLine[] {
    return this.#lines;
  }

  get isOpen(): boolean {
    return OpenStatuses.includes(this.#state.status);
  }

  get total(): number {
    return sumBy(this.lines, ({ state }) => round(state.quantity * state.unitCost));
  }

  get itemIds(): number[] {
    return this.lines.map((line) => line.state.itemId);
  }

  isOverdue(today: DateOnly): boolean {
    return this.isOpen && this.#state.expectedOn < today;
  }

  /** Replaces the lines of an order nothing was delivered on yet. */
  change(items: readonly OrderedItem[]): void {
    if (this.#state.status !== "Ordered") {
      throw new BusinessRuleError("order_started", `The lines of ${this.#state.number} are final now that it is ${this.#state.status}.`);
    }
    checkLines(items);
    this.#lines = items.map((item) => {
      const line = this.#lines.find((l) => l.state.itemId === item.itemId);
      line?.change(item.quantity, item.unitCost);
      return line ?? newLine(item);
    });
  }

  /** Everything not received yet. */
  outstanding(): Received[] {
    return this.lines.filter((line) => line.outstanding > 0).map((line) => ({ itemId: line.state.itemId, quantity: line.outstanding }));
  }

  receive(deliveries: readonly Received[], now: Date): void {
    this.#ensureOpen();
    for (const { itemId, quantity } of deliveries) {
      const line = this.#line(itemId);
      if (quantity > line.outstanding) {
        throw new BusinessRuleError(
          "more_than_ordered",
          `Only ${Formats.whole(line.outstanding)} of item ${itemId} are still to come on ${this.#state.number}.`,
        );
      }
      line.receive(quantity);
    }
    this.#follow(now);
  }

  /** Undoes a receipt that was entered by mistake. */
  takeBack({ itemId, quantity }: Received, now: Date): void {
    if (this.#state.status === "Closed") {
      throw new BusinessRuleError("order_closed", `Purchase order ${this.#state.number} is closed, so its receipts are final.`);
    }
    this.#line(itemId).receive(-quantity);
    this.#follow(now);
  }

  reschedule(expectedOn: DateOnly, now: Date): void {
    this.#ensureOpen();
    if (expectedOn < dateOf(now)) {
      throw new BusinessRuleError("date_in_past", `An order can't be expected on ${expectedOn}, which has passed.`);
    }
    this.#state.expectedOn = expectedOn;
    this.#state.overdueReported = false;
  }

  cancel(reason: string): void {
    this.#end("Cancelled", reason);
  }

  /** Gives up on what was not delivered. */
  close(reason: string): void {
    this.#end("Closed", reason);
  }

  reportOverdue(now: Date): void {
    const s = this.#state;
    if (this.isOverdue(dateOf(now)) && !s.overdueReported) {
      s.overdueReported = true;
      const { number, supplierId, expectedOn } = s;
      this.raise((): PurchaseOrderOverdue => ({
        type: "PurchaseOrderOverdue",
        occurredAt: now,
        orderId: this.id,
        orderNumber: number,
        supplierId,
        expectedOn,
      }));
    }
  }

  #follow(now: Date): void {
    const complete = this.lines.every((line) => line.outstanding === 0);
    const started = this.lines.some((line) => line.state.received > 0);
    this.#moveTo(complete ? "Received" : started ? "PartiallyReceived" : "Ordered");
    this.#state.completedOn = complete ? dateOf(now) : null;
  }

  #end(status: OrderStatus, reason: string): void {
    const text = Guard.text(reason, "Reason", PurchaseOrder.ReasonMaxLength);
    this.#moveTo(status);
    this.#state.closeReason = text;
  }

  #moveTo(status: OrderStatus): void {
    PurchaseOrder.Transitions.ensureCanTransition(this.#state.status, status);
    this.#state.status = status;
  }

  #ensureOpen(): void {
    const { number, status } = this.#state;
    if (!this.isOpen) {
      throw new BusinessRuleError("order_not_open", `Purchase order ${number} is ${status.toLowerCase()} and expects nothing more.`);
    }
  }

  #line(itemId: number): OrderLine {
    const line = this.lines.find((l) => l.state.itemId === itemId);
    if (!line) {
      throw new BusinessRuleError("item_not_ordered", `Item ${itemId} is not on ${this.#state.number}.`);
    }
    return line;
  }
}

function checkLines(items: readonly OrderedItem[]): void {
  if (items.length === 0 || items.length > PurchaseOrder.MaxLines) {
    throw new BusinessRuleError("line_count", `A purchase order has 1 to ${PurchaseOrder.MaxLines} lines.`);
  }
  if (new Set(items.map((item) => item.itemId)).size < items.length) {
    throw new BusinessRuleError("duplicate_item", "An item can be on a purchase order only once.");
  }
}

function newLine({ itemId, quantity, unitCost }: OrderedItem): OrderLine {
  return new OrderLine(0, { itemId, quantity, unitCost, received: 0 });
}

import { switchActive } from "../common/active.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Formats } from "../common/formats.js";
import { Guard } from "../common/guard.js";
import { orderQuantity, type PlanningRules, type Replenishment } from "../planning/replenishment.js";

export interface ItemDetails extends PlanningRules {
  name: string;
  unit: string;
  supplierId: number;
  unitCost: number;
  /** Days of issues the average usage is based on. */
  usageDays: number;
}

export interface ItemState extends ItemDetails {
  id: number;
  version: number;
  code: string;
  onHand: number;
  isLow: boolean;
  isOut: boolean;
  isActive: boolean;
  createdAt: Date;
}

interface ItemEvent extends DomainEvent {
  readonly itemId: number;
  readonly itemCode: string;
}

export interface ItemBelowReorderPoint extends ItemEvent {
  readonly type: "ItemBelowReorderPoint";
  readonly reorderPoint: number;
  readonly onHand: number;
  readonly incoming: number;
  readonly suggested: number;
}

export interface ItemOutOfStock extends ItemEvent {
  readonly type: "ItemOutOfStock";
  readonly incoming: number;
}

export class Item extends AggregateRoot {
  static readonly CodeMaxLength = 30;
  static readonly NameMaxLength = 150;
  static readonly UnitMaxLength = 20;
  static readonly MaxQuantity = 10_000_000;
  static readonly MaxUnitCost = 1_000_000;

  readonly state: Readonly<ItemState>;
  readonly #state: ItemState;

  private constructor(state: ItemState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, details: ItemDetails, now: Date): Item {
    const item = new Item({
      id: 0,
      version: 0,
      code: Guard.code(code, "Code", Item.CodeMaxLength),
      name: "",
      unit: "",
      supplierId: 0,
      unitCost: 0,
      usageDays: 0,
      leadTimeDays: 0,
      minimumOrder: 1,
      orderMultiple: 1,
      coverDays: 0,
      serviceLevel: 0,
      fixedSafetyStock: null,
      onHand: 0,
      isLow: false,
      // An item starts without stock, which is no news.
      isOut: true,
      isActive: true,
      createdAt: now,
    });
    item.update(details);
    return item;
  }

  static restore(state: ItemState): Item {
    return new Item(state);
  }

  get code(): string {
    return this.#state.code;
  }

  update(details: ItemDetails): void {
    const s = this.#state;
    s.name = Guard.text(details.name, "Name", Item.NameMaxLength);
    s.unit = Guard.text(details.unit, "Unit", Item.UnitMaxLength);
    s.supplierId = details.supplierId;
    s.unitCost = Guard.range(details.unitCost, "Unit cost", 0, Item.MaxUnitCost);
    s.usageDays = Guard.range(details.usageDays, "Usage days", 1, 730);
    s.leadTimeDays = Guard.range(details.leadTimeDays, "Lead time", 0, 365);
    s.minimumOrder = Guard.range(details.minimumOrder, "Minimum order", 1, Item.MaxQuantity);
    s.orderMultiple = Guard.range(details.orderMultiple, "Order multiple", 1, Item.MaxQuantity);
    s.coverDays = Guard.range(details.coverDays, "Cover days", 0, 365);
    s.serviceLevel = Guard.range(details.serviceLevel, "Service level", 51, 99);
    s.fixedSafetyStock = details.fixedSafetyStock;
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Item", this.code);
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("item_inactive", `Item ${this.code} is inactive and can't be ordered or received.`);
    }
  }

  /** Adds to the stock, or takes from it when <quantity> is negative, and returns the new stock. */
  move(quantity: number): number {
    const s = this.#state;
    if (s.onHand + quantity < 0) {
      throw new BusinessRuleError(
        "not_enough_stock",
        `There ${s.onHand === 1 ? "is" : "are"} only ${Formats.whole(s.onHand)} ${s.unit} of ${s.code} in stock.`,
      );
    }
    s.onHand = Guard.range(s.onHand + quantity, "Stock", 0, Item.MaxQuantity);
    return s.onHand;
  }

  ensureOrderable(quantity: number): void {
    this.ensureActive();
    const { minimumOrder, orderMultiple, code } = this.#state;
    const nearest = orderQuantity(this.#state, quantity);
    if (quantity !== nearest) {
      throw new BusinessRuleError(
        "quantity_not_orderable",
        `Item ${code} is ordered from ${Formats.whole(minimumOrder)} up in multiples of ${Formats.whole(orderMultiple)}; the next quantity is ${Formats.whole(nearest)}.`,
      );
    }
  }

  /** Reports once when the item gets low and once when it runs out. */
  refresh(plan: Replenishment, now: Date): void {
    const s = this.#state;
    const about = () => ({ occurredAt: now, itemId: this.id, itemCode: s.code });
    const { isLow, isOut, reorderPoint, onHand, incoming, suggested } = plan;
    if (isLow && !s.isLow) {
      this.raise((): ItemBelowReorderPoint => ({ type: "ItemBelowReorderPoint", ...about(), reorderPoint, onHand, incoming, suggested }));
    }
    if (isOut && !s.isOut) {
      this.raise((): ItemOutOfStock => ({ type: "ItemOutOfStock", ...about(), incoming }));
    }
    s.isLow = isLow;
    s.isOut = isOut;
  }
}

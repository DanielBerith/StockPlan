import { z } from "zod";
import { dateOf } from "../../domain/common/dates.js";
import { monthOf } from "../../domain/common/months.js";
import { Item, type ItemState } from "../../domain/items/item.js";
import { stockHistory, type StockMonth } from "../../domain/items/stock-history.js";
import type { Replenishment } from "../../domain/planning/replenishment.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, id, integer, number, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";
import { plansFor, refreshItems, type Tx } from "../planning/stock-planning.js";

const quantity = (min: number) => integer(min, Item.MaxQuantity);

const details = {
  name: text(Item.NameMaxLength),
  unit: text(Item.UnitMaxLength).default("pcs"),
  supplierId: id(),
  unitCost: number({ min: 0, minInclusive: true, max: Item.MaxUnitCost, decimals: 4 }),
  leadTimeDays: integer(0, 365),
  minimumOrder: quantity(1).default(1),
  orderMultiple: quantity(1).default(1),
  usageDays: integer(1, 730).default(90),
  coverDays: integer(0, 365).default(30),
  serviceLevel: integer(51, 99).default(95),
  fixedSafetyStock: quantity(0)
    .nullish()
    .transform((value) => value ?? null),
};

const createRequest = object({ code: code(Item.CodeMaxLength), ...details });

const updateRequest = object(details);

const itemQuery = z.object({
  search: query.text(),
  supplierId: query.id(),
  isActive: query.boolean(),
  isLow: query.boolean(),
  isOut: query.boolean(),
  ...pagingShape,
});

const historyQuery = z.object({ months: query.integer(1, 36) });

const rulesQuery = z.object({
  leadTimeDays: query.integer(0, 365),
  serviceLevel: query.integer(51, 99),
  coverDays: query.integer(0, 365),
  minimumOrder: query.integer(1, Item.MaxQuantity),
  orderMultiple: query.integer(1, Item.MaxQuantity),
});

export type ItemDto = Omit<ItemState, "version">;

export interface PlannedItemDto extends ItemDto {
  plan: Replenishment | null;
}

export class ItemService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ItemDto> {
    const filter = parse(itemQuery, input);
    return this.#uow.read((tx) => mapPage(tx.items.list(filter), itemDto));
  }

  get(id: number): PlannedItemDto {
    return this.#uow.read((tx) => {
      const item = found(tx.items.get(id), "Item", id);
      return plannedDto(item, plansFor(tx, [item]));
    });
  }

  /** What the plan of an item would be with other rules, without changing the item. */
  tryRules(id: number, input: unknown): Replenishment {
    const rules = Object.fromEntries(Object.entries(parse(rulesQuery, input)).filter(([, value]) => value !== undefined));
    return this.#uow.read((tx) => found(plansFor(tx, [found(tx.items.get(id), "Item", id)], rules).get(id), "Item", id));
  }

  /** Opening and closing stock and what moved, per month. */
  history(id: number, input: unknown): StockMonth[] {
    const { months = 12 } = parse(historyQuery, input);
    return this.#uow.read((tx) => {
      const item = found(tx.items.get(id), "Item", id);
      return stockHistory(tx.movements.monthTotals(id), item.state.onHand, monthOf(dateOf(tx.now)), months);
    });
  }

  create(actor: string, input: unknown): Promise<PlannedItemDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      found(tx.suppliers.get(request.supplierId), "Supplier", request.supplierId).ensureActive();
      const item = Item.create(request.code, request, tx.now);
      if (tx.items.codeTaken(item.code)) {
        throw new ConflictError(`Item code ${item.code} is already in use.`);
      }
      tx.items.add(item);
      return plannedDto(item, refreshItems(tx, [item]));
    });
  }

  update(actor: string, id: number, input: unknown): Promise<PlannedItemDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (item, tx) => {
      if (request.supplierId !== item.state.supplierId) {
        found(tx.suppliers.get(request.supplierId), "Supplier", request.supplierId).ensureActive();
      }
      item.update(request);
    });
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<PlannedItemDto> {
    return this.#change(actor, id, (item) => item.setActive(isActive));
  }

  #change(actor: string, id: number, change: (item: Item, tx: Tx) => void): Promise<PlannedItemDto> {
    return this.#uow.write(actor, (tx) => {
      const item = found(tx.items.get(id), "Item", id);
      change(item, tx);
      return plannedDto(item, refreshItems(tx, [item]));
    });
  }
}

function itemDto(item: Item): ItemDto {
  const { version: _version, ...state } = item.state;
  return { ...state, id: item.id };
}

function plannedDto(item: Item, plans: ReadonlyMap<number, Replenishment>): PlannedItemDto {
  return { ...itemDto(item), plan: plans.get(item.id) ?? null };
}

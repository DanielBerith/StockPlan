import { z } from "zod";
import { BusinessRuleError } from "../../domain/common/errors.js";
import { Item } from "../../domain/items/item.js";
import { MovementKinds, StockMovement, type MovementDetails, type MovementState } from "../../domain/items/stock-movement.js";
import { mapPage, type Paged } from "../common/paging.js";
import { checkDateRange, integer, object, optionalText, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";
import { refreshItems, type Tx } from "../planning/stock-planning.js";

const moveRequest = object({ quantity: integer(1, Item.MaxQuantity), note: optionalText(StockMovement.NoteMaxLength) });

const adjustRequest = object({
  quantity: integer(-Item.MaxQuantity, Item.MaxQuantity),
  note: text(StockMovement.NoteMaxLength),
});

const countRequest = object({ counted: integer(0, Item.MaxQuantity), note: text(StockMovement.NoteMaxLength) });

const reverseRequest = object({ note: text(StockMovement.NoteMaxLength) });

const movementQuery = z
  .object({
    itemId: query.id(),
    orderId: query.id(),
    kind: query.oneOf(MovementKinds),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export type MovementDto = Omit<MovementState, "version">;

export class StockService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<MovementDto> {
    const filter = parse(movementQuery, input);
    return this.#uow.read((tx) => mapPage(tx.movements.list(filter), movementDto));
  }

  /** Stock that did not come from a purchase order, such as opening stock or a customer return. */
  receive(actor: string, itemId: number, input: unknown): Promise<MovementDto> {
    const { quantity, note } = parse(moveRequest, input);
    return this.#move(actor, itemId, (item) => {
      item.ensureActive();
      return { itemId, kind: "Receipt", quantity, note, orderId: null };
    });
  }

  issue(actor: string, itemId: number, input: unknown): Promise<MovementDto> {
    const { quantity, note } = parse(moveRequest, input);
    return this.#move(actor, itemId, () => ({ itemId, kind: "Issue", quantity: -quantity, note, orderId: null }));
  }

  adjust(actor: string, itemId: number, input: unknown): Promise<MovementDto> {
    const { quantity, note } = parse(adjustRequest, input);
    return this.#move(actor, itemId, () => ({ itemId, kind: "Adjustment", quantity, note, orderId: null }));
  }

  /** Adjusts the stock to what was counted. */
  count(actor: string, itemId: number, input: unknown): Promise<MovementDto> {
    const { counted, note } = parse(countRequest, input);
    return this.#move(actor, itemId, (item) => ({
      itemId,
      kind: "Adjustment",
      quantity: counted - item.state.onHand,
      note,
      orderId: null,
    }));
  }

  /** Undoes a movement with the opposite one. A receipt goes back on its purchase order as still to come. */
  reverse(actor: string, id: number, input: unknown): Promise<MovementDto> {
    const { note } = parse(reverseRequest, input);
    return this.#uow.write(actor, (tx) => {
      const movement = found(tx.movements.get(id), "StockMovement", id);
      const { itemId, orderId, quantity } = movement.state;
      const item = found(tx.items.get(itemId), "Item", itemId);
      const reversal = tx.movements.add(movement.reverse(note, item.move(-quantity), tx.actor, tx.now));
      if (orderId !== null) {
        found(tx.orders.get(orderId), "PurchaseOrder", orderId).takeBack({ itemId, quantity }, tx.now);
      }
      refreshItems(tx, [item]);
      return movementDto(reversal);
    });
  }

  #move(actor: string, itemId: number, describe: (item: Item) => MovementDetails): Promise<MovementDto> {
    return this.#uow.write(actor, (tx) => {
      const item = found(tx.items.get(itemId), "Item", itemId);
      const movement = moveStock(tx, item, describe(item));
      refreshItems(tx, [item]);
      return movementDto(movement);
    });
  }
}

export function moveStock(tx: Tx, item: Item, details: MovementDetails): StockMovement {
  if (details.quantity === 0) {
    throw new BusinessRuleError("nothing_to_move", `The stock of ${item.code} does not change.`);
  }
  return tx.movements.add(StockMovement.record(details, item.move(details.quantity), tx.actor, tx.now));
}

function movementDto(movement: StockMovement): MovementDto {
  const { version: _version, ...state } = movement.state;
  return { ...state, id: movement.id };
}

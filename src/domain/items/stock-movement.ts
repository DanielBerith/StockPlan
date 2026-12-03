import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

export const MovementKinds = ["Receipt", "Issue", "Adjustment"] as const;
export type MovementKind = (typeof MovementKinds)[number];

export interface MovementDetails {
  itemId: number;
  kind: MovementKind;
  /** Positive into stock, negative out of it. */
  quantity: number;
  /** Why, or for what, such as a job number or a count. */
  note: string | null;
  orderId: number | null;
}

export interface MovementState extends MovementDetails {
  id: number;
  version: number;
  /** Stock after the movement. */
  balance: number;
  date: DateOnly;
  reversalOf: number | null;
  isReversed: boolean;
  recordedBy: string;
  recordedAt: Date;
}

export class StockMovement extends AggregateRoot {
  static readonly NoteMaxLength = 200;

  readonly state: Readonly<MovementState>;
  readonly #state: MovementState;

  private constructor(state: MovementState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static record(details: MovementDetails, balance: number, actor: string, now: Date): StockMovement {
    return new StockMovement({
      id: 0,
      version: 0,
      itemId: details.itemId,
      kind: details.kind,
      quantity: details.quantity,
      note: Guard.optionalText(details.note, "Note", StockMovement.NoteMaxLength),
      orderId: details.orderId,
      balance,
      date: dateOf(now),
      reversalOf: null,
      isReversed: false,
      recordedBy: actor,
      recordedAt: now,
    });
  }

  static restore(state: MovementState): StockMovement {
    return new StockMovement(state);
  }

  /** The opposite movement. Neither of the two counts as usage. */
  reverse(note: string, balance: number, actor: string, now: Date): StockMovement {
    const { isReversed, reversalOf, quantity } = this.#state;
    if (isReversed || reversalOf !== null) {
      throw new BusinessRuleError(
        "movement_already_reversed",
        `Movement ${this.id} ${isReversed ? "was already reversed" : "is itself a reversal"}.`,
      );
    }
    this.#state.isReversed = true;
    const opposite = StockMovement.record({ ...this.#state, quantity: -quantity, note }, balance, actor, now);
    opposite.#state.reversalOf = this.id;
    return opposite;
  }
}

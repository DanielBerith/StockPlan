import { addDays, dateOf } from "../../domain/common/dates.js";
import { sumBy } from "../../domain/common/numbers.js";
import type { Item } from "../../domain/items/item.js";
import { replenish, type PlanningRules, type Replenishment } from "../../domain/planning/replenishment.js";
import { usageOf } from "../../domain/planning/usage.js";
import type { Transaction } from "../common/ports.js";
import type { Repositories } from "../repositories.js";

export type Tx = Transaction<Repositories>;

/** The reorder point and suggested order of several items, from their recent issues and open orders, optionally with other rules. */
export function plansFor(tx: Tx, items: readonly Item[], rules: Partial<PlanningRules> = {}): Map<number, Replenishment> {
  const today = dateOf(tx.now);
  const ids = items.map((item) => item.id);
  const longest = Math.max(1, ...items.map((item) => item.state.usageDays));
  const issued = tx.movements.issued(ids, addDays(today, -longest));
  const arrivals = tx.orders.arrivals(ids);
  return new Map(
    items.map((item) => {
      const { createdAt, usageDays, onHand } = item.state;
      const usage = usageOf(issued.get(item.id) ?? [], dateOf(createdAt), usageDays, today);
      const incoming = sumBy(arrivals.get(item.id) ?? [], (a) => a.quantity);
      return [item.id, replenish({ ...item.state, ...rules }, usage, { onHand, incoming })];
    }),
  );
}

/** Works out which items are low or out of stock after a change to their stock or orders. */
export function refreshItems(tx: Tx, items: readonly Item[]): Map<number, Replenishment> {
  tx.save();
  const plans = plansFor(tx, items);
  for (const item of items) {
    const plan = plans.get(item.id);
    if (plan && item.state.isActive) {
      item.refresh(plan, tx.now);
    }
  }
  return plans;
}

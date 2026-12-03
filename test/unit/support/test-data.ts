import { expect } from "vitest";
import { BusinessRuleError } from "../../../src/domain/common/errors.js";
import { Item, type ItemDetails } from "../../../src/domain/items/item.js";
import { PurchaseOrder, type OrderedItem } from "../../../src/domain/orders/purchase-order.js";
import type { PlanningRules, Replenishment } from "../../../src/domain/planning/replenishment.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const Now = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";

export function on(date: string): Date {
  return new Date(`${date}T09:00:00Z`);
}

/** Ordered per 50 from 100 up, delivered in 10 days, with 20 days of cover and a safety stock of 30. */
export const Rules: PlanningRules = {
  leadTimeDays: 10,
  minimumOrder: 100,
  orderMultiple: 50,
  coverDays: 20,
  serviceLevel: 95,
  fixedSafetyStock: 30,
};

export function item(overrides: Partial<ItemDetails> = {}, onHand = 0): Item {
  const details = { name: "Filter", unit: "pcs", supplierId: 1, unitCost: 2.5, usageDays: 30, ...Rules, ...overrides };
  const created = Item.create("FILTER", details, Now);
  created.assignId(7);
  if (onHand > 0) {
    created.move(onHand);
    created.refresh(plan({ onHand }), Now);
    created.dequeueEvents();
  }
  return created;
}

export function plan(overrides: Partial<Replenishment> = {}): Replenishment {
  return {
    onHand: 500,
    incoming: 0,
    averageUsage: 5,
    safetyStock: 30,
    reorderPoint: 80,
    daysOfStock: 100,
    isLow: false,
    isOut: false,
    suggested: 0,
    ...overrides,
  };
}

/** 100 of item 1 and 40 of item 2, promised for 26 March. */
export function order(items: readonly OrderedItem[] = [line(1, 100), line(2, 40)]): PurchaseOrder {
  const placed = PurchaseOrder.place(12, 3, items, "2026-03-26", "user1", Now);
  placed.assignId(5);
  return placed;
}

export function line(itemId: number, quantity: number, unitCost = 1.5): OrderedItem {
  return { itemId, quantity, unitCost };
}

/** Runs <act> and returns the code of the rule it broke. */
export function brokenRule(act: () => unknown): string {
  try {
    act();
  } catch (error) {
    expect(error).toBeInstanceOf(BusinessRuleError);
    return (error as BusinessRuleError).code;
  }
  throw new Error("No rule was broken.");
}

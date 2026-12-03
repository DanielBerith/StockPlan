import { describe, expect, it } from "vitest";
import { stockHistory } from "../../../src/domain/items/stock-history.js";
import { StockMovement } from "../../../src/domain/items/stock-movement.js";
import { Supplier } from "../../../src/domain/suppliers/supplier.js";
import { brokenRule, item, Now, plan, Today } from "../support/test-data.js";

describe("an item", () => {
  it("starts without stock", () => {
    expect(item().state).toMatchObject({ code: "FILTER", onHand: 0, isOut: true, isLow: false, isActive: true });
  });

  it("can't issue more than it has", () => {
    const i = item();
    expect([i.move(10), i.move(-9)]).toEqual([10, 1]);
    expect(() => i.move(-2)).toThrow("There is only 1 pcs of FILTER in stock.");
    expect(brokenRule(() => i.move(-2))).toBe("not_enough_stock");
    expect(brokenRule(() => i.move(10_000_000))).toBe("out_of_range");
    expect([i.state.onHand, i.move(-1)]).toEqual([1, 0]);
  });

  it("is ordered in its own quantities", () => {
    const i = item();
    expect(() => i.ensureOrderable(150)).not.toThrow();
    expect(brokenRule(() => i.ensureOrderable(50))).toBe("quantity_not_orderable");
    expect(() => i.ensureOrderable(120)).toThrow("Item FILTER is ordered from 100 up in multiples of 50; the next quantity is 150.");
    i.setActive(false);
    expect(brokenRule(() => i.ensureOrderable(150))).toBe("item_inactive");
  });

  it("reports once when it gets low and once when it runs out", () => {
    const i = item({}, 500);
    const about = { occurredAt: Now, itemId: 7, itemCode: "FILTER" };
    const low = plan({ onHand: 60, isLow: true, suggested: 150 });
    i.refresh(low, Now);
    i.refresh(low, Now);
    expect(i.dequeueEvents()).toEqual([
      { type: "ItemBelowReorderPoint", ...about, reorderPoint: 80, onHand: 60, incoming: 0, suggested: 150 },
    ]);
    i.refresh(plan({ onHand: 0, incoming: 150, isOut: true }), Now);
    expect(i.dequeueEvents()).toEqual([{ type: "ItemOutOfStock", ...about, incoming: 150 }]);
    i.refresh(plan({ onHand: 0, isLow: true, isOut: true }), Now);
    expect(i.dequeueEvents().map((e) => e.type)).toEqual(["ItemBelowReorderPoint"]);
  });

  it.each([
    [{ name: "" }, "required"],
    [{ unit: "x".repeat(21) }, "too_long"],
    [{ unitCost: -1 }, "out_of_range"],
    [{ usageDays: 0 }, "out_of_range"],
    [{ leadTimeDays: 366 }, "out_of_range"],
    [{ minimumOrder: 0 }, "out_of_range"],
    [{ orderMultiple: 0 }, "out_of_range"],
    [{ serviceLevel: 100 }, "out_of_range"],
  ])("refuses the details %o", (details, code) => {
    expect(brokenRule(() => item(details))).toBe(code);
  });
});

describe("a stock movement", () => {
  const issue = () => {
    const movement = StockMovement.record({ itemId: 7, kind: "Issue", quantity: -20, note: " ", orderId: null }, 80, "user2", Now);
    movement.assignId(9);
    return movement;
  };

  it("keeps the stock after it and who recorded it", () => {
    expect(issue().state).toMatchObject({ balance: 80, note: null, date: Today, recordedBy: "user2", isReversed: false, reversalOf: null });
  });

  it("is undone by the opposite movement, once", () => {
    const movement = issue();
    const reversal = movement.reverse("Issued twice", 100, "user1", Now);
    expect(reversal.state).toMatchObject({
      kind: "Issue",
      quantity: 20,
      balance: 100,
      reversalOf: 9,
      isReversed: false,
      note: "Issued twice",
    });
    expect(movement.state.isReversed).toBe(true);
    expect(() => movement.reverse("Again", 120, "user1", Now)).toThrow("Movement 9 was already reversed.");
    reversal.assignId(10);
    expect(() => reversal.reverse("Back", 80, "user1", Now)).toThrow("Movement 10 is itself a reversal.");
  });
});

describe("the stock history", () => {
  it("works back from the stock on hand", () => {
    const totals = [
      { month: "2026-01", kind: "Receipt" as const, quantity: 100 },
      { month: "2026-03", kind: "Issue" as const, quantity: -35 },
      { month: "2026-03", kind: "Adjustment" as const, quantity: -5 },
    ];
    expect(stockHistory(totals, 60, "2026-03", 3)).toEqual([
      { month: "2026-01", opening: 0, received: 100, issued: 0, adjusted: 0, closing: 100 },
      { month: "2026-02", opening: 100, received: 0, issued: 0, adjusted: 0, closing: 100 },
      { month: "2026-03", opening: 100, received: 0, issued: 35, adjusted: -5, closing: 60 },
    ]);
  });
});

describe("a supplier", () => {
  it("takes no orders while inactive", () => {
    const supplier = Supplier.create("sup-a", { name: "Supplier A", email: null }, Now);
    supplier.setActive(false);
    expect(supplier.code).toBe("SUP-A");
    expect(brokenRule(() => supplier.ensureActive())).toBe("supplier_inactive");
    expect(brokenRule(() => supplier.setActive(false))).toBe("supplier_already_inactive");
  });
});

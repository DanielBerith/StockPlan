import { describe, expect, it } from "vitest";
import { projectStock } from "../../../src/domain/planning/projection.js";
import { orderQuantity, replenish, safetyFactor } from "../../../src/domain/planning/replenishment.js";
import { usageOf, type Usage } from "../../../src/domain/planning/usage.js";
import { Rules, Today } from "../support/test-data.js";

const issued = (date: string, quantity: number) => ({ date, quantity });

describe("the average usage", () => {
  it("spreads what was issued over every day of the window", () => {
    const issues = [issued("2026-03-10", 30), issued("2026-03-12", 20), issued("2026-03-12", 10)];
    expect(usageOf(issues, "2025-01-01", 10, Today)).toEqual({ days: 10, total: 60, average: 6, deviation: 12 });
  });

  it("counts full days only, from the start of the window", () => {
    const issues = [issued("2026-03-05", 100), issued("2026-03-06", 7), issued("2026-03-15", 3), issued(Today, 100)];
    expect(usageOf(issues, "2025-01-01", 10, Today)).toMatchObject({ total: 10, average: 1 });
  });

  it("starts when the item was added", () => {
    expect(usageOf([issued("2026-03-14", 12)], "2026-03-12", 90, Today)).toMatchObject({ days: 4, average: 3 });
    expect(usageOf([issued(Today, 12)], Today, 90, Today)).toEqual({ days: 0, total: 0, average: 0, deviation: 0 });
  });

  it("has no deviation when every day is the same", () => {
    const issues = [issued("2026-03-13", 5), issued("2026-03-14", 5), issued("2026-03-15", 5)];
    expect(usageOf(issues, "2025-01-01", 3, Today)).toMatchObject({ average: 5, deviation: 0 });
  });
});

describe("the safety stock", () => {
  it.each([
    [51, 0.025],
    [80, 0.842],
    [90, 1.282],
    [95, 1.645],
    [99, 2.326],
  ])("for a service level of %i%% is %f deviations", (level, factor) => {
    expect(safetyFactor(level)).toBeCloseTo(factor, 2);
  });

  it("grows with the deviation and the root of the lead time, and is rounded up", () => {
    const usage: Usage = { days: 30, total: 150, average: 5, deviation: 4 };
    const rules = { ...Rules, fixedSafetyStock: null };
    const safety = (overrides: object, deviation = 4) =>
      replenish({ ...rules, ...overrides }, { ...usage, deviation }, { onHand: 0, incoming: 0 }).safetyStock;
    expect(safety({ leadTimeDays: 9 })).toBe(20);
    expect(safety({ leadTimeDays: 36 })).toBe(40);
    expect(safety({ leadTimeDays: 9, serviceLevel: 99 })).toBe(28);
    expect(safety({}, 0)).toBe(0);
    expect(safety({ fixedSafetyStock: 7 })).toBe(7);
  });
});

describe("replenishment", () => {
  const usage: Usage = { days: 30, total: 150, average: 5, deviation: 4 };
  const plan = (onHand: number, incoming = 0, rules = {}) => replenish({ ...Rules, ...rules }, usage, { onHand, incoming });

  it("has a reorder point of one lead time plus the safety stock", () => {
    expect(plan(200)).toEqual({
      onHand: 200,
      incoming: 0,
      averageUsage: 5,
      safetyStock: 30,
      reorderPoint: 80,
      daysOfStock: 40,
      isLow: false,
      isOut: false,
      suggested: 0,
    });
  });

  it.each([
    [81, 0, false],
    [80, 0, true],
    [30, 50, true],
    [30, 51, false],
  ])("with %i on hand and %i on order is low: %s", (onHand, incoming, isLow) => {
    expect(plan(onHand, incoming).isLow).toBe(isLow);
  });

  it("orders up to the reorder point and the cover, rounded up to the minimum and the multiple", () => {
    expect(plan(80).suggested).toBe(100);
    expect(plan(10).suggested).toBe(200);
    expect(plan(30).suggested).toBe(150);
    expect(plan(10, 20).suggested).toBe(150);
    expect(plan(80, 0, { minimumOrder: 1, orderMultiple: 1 }).suggested).toBe(100);
    expect(plan(80, 0, { minimumOrder: 1, orderMultiple: 1, coverDays: 0 }).suggested).toBe(1);
  });

  it("suggests nothing for an item that is never used", () => {
    const unused = replenish(
      { ...Rules, fixedSafetyStock: null },
      { days: 30, total: 0, average: 0, deviation: 0 },
      { onHand: 0, incoming: 0 },
    );
    expect(unused).toMatchObject({ reorderPoint: 0, isLow: false, isOut: true, suggested: 0, daysOfStock: null });
  });

  it.each([
    [1, 1, 37, 37],
    [100, 1, 37, 100],
    [1, 12, 37, 48],
    [100, 12, 37, 108],
    [100, 50, 100, 100],
    [100, 50, 101, 150],
  ])("with a minimum of %i and a multiple of %i orders %i as %i", (minimumOrder, orderMultiple, needed, quantity) => {
    expect(orderQuantity({ minimumOrder, orderMultiple }, needed)).toBe(quantity);
  });
});

describe("the projected stock", () => {
  it("falls by the average usage and rises with each order", () => {
    const { days, runsOutOn } = projectStock(10, 4, [{ expectedOn: "2026-03-19", quantity: 6 }], Today, 4);
    expect(days).toEqual([
      { date: "2026-03-17", arriving: 0, onHand: 6 },
      { date: "2026-03-18", arriving: 0, onHand: 2 },
      { date: "2026-03-19", arriving: 6, onHand: 4 },
      { date: "2026-03-20", arriving: 0, onHand: 0 },
    ]);
    expect(runsOutOn).toBe("2026-03-20");
  });

  it("takes overdue orders to arrive tomorrow", () => {
    const arrivals = [
      { expectedOn: "2026-03-01", quantity: 5 },
      { expectedOn: "2026-03-17", quantity: 2 },
    ];
    expect(projectStock(0, 1, arrivals, Today, 2).days.map((d) => [d.arriving, d.onHand])).toEqual([
      [7, 6],
      [0, 5],
    ]);
  });

  it("never runs out without usage", () => {
    expect(projectStock(3, 0, [], Today, 30).runsOutOn).toBeNull();
  });
});

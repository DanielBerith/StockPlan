import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, Today, type TestApp } from "../support/harness.js";

describe("stock movements", () => {
  let t: TestApp;
  let id: number;

  beforeEach(async () => {
    t = await startApp();
    ({ id } = await t.api.item(200));
  });

  afterEach(async () => {
    await t.close();
  });

  const onHand = async () => (await t.api.getItem(id)).onHand;

  it("add up to the stock on hand", async () => {
    expect(await t.api.issue(id, 30)).toMatchObject({
      kind: "Issue",
      quantity: -30,
      balance: 170,
      note: "Job 1001",
      date: Today,
      recordedBy: "user1",
    });
    expect(created(await t.api.move(id, "adjust", { quantity: -5, note: "Damaged" }))).toMatchObject({ kind: "Adjustment", balance: 165 });
    expect(created(await t.api.move(id, "receive", { quantity: 10 }))).toMatchObject({ kind: "Receipt", balance: 175, note: null });
    expect(await onHand()).toBe(175);
  });

  it("set the stock to what was counted", async () => {
    expect(created(await t.api.move(id, "count", { counted: 188, note: "Yearly count" }))).toMatchObject({ quantity: -12, balance: 188 });
    expect(problem(await t.api.move(id, "count", { counted: 188, note: "Yearly count" }), 422).code).toBe("nothing_to_move");
  });

  it("can't take the stock below zero", async () => {
    const body = problem(await t.api.move(id, "issue", { quantity: 201 }), 422);
    expect([body.code, body.detail]).toEqual(["not_enough_stock", expect.stringContaining("only 200 pcs")]);
    expect(await onHand()).toBe(200);
  });

  it.each([
    ["issue", { quantity: 0 }, "quantity"],
    ["issue", { quantity: 1.5 }, "quantity"],
    ["adjust", { quantity: 5 }, "note"],
    ["count", { counted: -1, note: "Count" }, "counted"],
  ] as const)("refuse to %s %o", async (action, request, field) => {
    expect(fieldErrors(problem(await t.api.move(id, action, request), 400), field)).not.toEqual([]);
  });

  it("can be reversed once", async () => {
    const issue = await t.api.issue(id, 30);
    expect(created(await t.api.reverse(issue.id))).toMatchObject({ kind: "Issue", quantity: 30, balance: 200, reversalOf: issue.id });
    expect(problem(await t.api.reverse(issue.id), 422).code).toBe("movement_already_reversed");
    problem(await t.api.reverse(99_999), 404);
  });

  it("that were reversed don't count as usage", async () => {
    const wrong = await t.api.issue(id, 100);
    await t.api.issue(id, 20);
    ok(await t.api.reverse(wrong.id), 201);
    t.goToDay(10);
    expect((await t.api.getItem(id)).plan).toMatchObject({ averageUsage: 2, reorderPoint: 50 });
  });

  it("can't reverse a receipt that was used since", async () => {
    const receipt = created(await t.api.move(id, "receive", { quantity: 50 }));
    await t.api.issue(id, 220);
    expect(problem(await t.api.reverse(receipt.id), 422).code).toBe("not_enough_stock");
  });

  it("make up the monthly history of an item", async () => {
    await t.api.issue(id, 30);
    t.goToDay(40);
    const wrong = await t.api.issue(id, 50);
    ok(await t.api.reverse(wrong.id), 201);
    await t.api.issue(id, 20);
    const history = await t.client.getOk(`/api/items/${id}/history?months=3`);
    expect(history.map((m: any) => [m.month, m.opening, m.received, m.issued, m.closing])).toEqual([
      ["2026-02", 0, 0, 0, 0],
      ["2026-03", 0, 200, 30, 170],
      ["2026-04", 170, 0, 20, 150],
    ]);
    expect(await t.client.getOk(`/api/items/${id}/history`)).toHaveLength(12);
  });

  it("are listed by item, kind and date, the latest first", async () => {
    const other = await t.api.item(10);
    t.goToDay(3);
    const issue = await t.api.issue(id, 5);
    const ids = async (query: string) => (await t.client.getOk(`/api/movements?${query}`)).items.map((m: any) => m.id);
    expect((await ids("")).length).toBe(3);
    expect((await ids(`itemId=${id}`))[0]).toBe(issue.id);
    expect(await ids("kind=Issue")).toEqual([issue.id]);
    expect(await ids("from=2026-03-17")).toEqual([issue.id]);
    expect(await ids(`to=${Today}&itemId=${other.id}`)).toHaveLength(1);
  });
});

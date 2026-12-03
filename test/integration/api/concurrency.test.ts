import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

const count = (responses: { status: number }[], status: number) => responses.filter((r) => r.status === status).length;

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("never issue more than there is", async () => {
    const { id } = await t.api.item(100);
    const issues = await Promise.all(Array.from({ length: 5 }, () => t.api.move(id, "issue", { quantity: 30 })));
    expect([count(issues, 201), count(issues, 422), (await t.api.getItem(id)).onHand]).toEqual([3, 2, 10]);
  });

  it("turn a suggestion into one order", async () => {
    const { id } = await t.api.item(10);
    const convert = () => t.client.post("/api/suggestions/order", { lines: [{ itemId: id }] });
    const orders = await Promise.all([convert(), convert(), convert()]);
    expect([count(orders, 201), count(orders, 422), (await t.api.getItem(id)).plan.incoming]).toEqual([1, 2, 100]);
  });

  it("receive an order once and give every order its own number", async () => {
    const { id, supplierId } = await t.api.item(0);
    const orders = await Promise.all(Array.from({ length: 5 }, () => t.api.postOrder(supplierId, [id, 100])));
    expect(new Set(orders.map((r) => r.body.number)).size).toBe(5);
    const receipts = await Promise.all(Array.from({ length: 3 }, () => t.api.step(orders[0]?.body.id, "receive")));
    expect([count(receipts, 200), count(receipts, 422), (await t.api.getItem(id)).onHand]).toEqual([1, 2, 100]);
  });
});

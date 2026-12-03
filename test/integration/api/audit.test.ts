import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records the steps of an order with who took them", async () => {
    const { id, supplierId } = await t.api.item(0);
    const order = await t.api.as("user2").order(supplierId, [id, 100]);
    ok(await t.api.as("user3").step(order.id, "receive", { lines: [{ itemId: id, quantity: 60 }] }));
    ok(await t.api.as("user2").step(order.id, "close", { reason: "Sold out" }));
    const entries = await audit(`entityType=PurchaseOrder&entityId=${order.id}`);
    expect(entries.map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from PartiallyReceived to Closed", "user2"],
      ["Status changed from Ordered to PartiallyReceived", "user3"],
      ["PurchaseOrder created", "user2"],
    ]);
    const [received] = await audit("entityType=PurchaseOrderLine&action=updated");
    expect([received.actor, received.changes]).toEqual(["user3", { received: { from: 0, to: 60 } }]);
    const movements = await audit("entityType=StockMovement");
    expect(movements.map((e) => [e.actor, e.changes.quantity, e.changes.balance])).toEqual([["user3", 60, 60]]);
  });

  it("records changed planning rules and nothing else from the request", async () => {
    const item = await t.api.item(0);
    const details = {
      name: "Filter",
      supplierId: item.supplierId,
      unitCost: 2.5,
      minimumOrder: 100,
      orderMultiple: 50,
      fixedSafetyStock: 30,
    };
    ok(await t.client.put(`/api/items/${item.id}`, { ...details, leadTimeDays: 14, colour: "red" }));
    const [entry] = await audit(`entityType=Item&entityId=${item.id}&action=updated`);
    expect(entry.changes).toEqual({ leadTimeDays: { from: 10, to: 14 } });
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.supplier();
    t.goToDay(2);
    await t.api.as("user8").supplier();
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-17")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("to=2026-03-17")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual([
      "Must be on or after from.",
    ]);
  });

  it("calls a request without an actor anonymous", async () => {
    const response = await t.app.server.inject({ method: "POST", url: "/api/suppliers", payload: { code: "SUP-A", name: "Supplier A" } });
    expect(response.statusCode).toBe(201);
    expect((await audit("entityType=Supplier&actor=anonymous")).map((e) => e.summary)).toEqual(["Supplier created"]);
  });
});

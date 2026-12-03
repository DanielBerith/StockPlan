import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("suppliers", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it("are created, changed and listed", async () => {
    const response = await t.client.post("/api/suppliers", { code: "sup-a", name: "Supplier A", email: "supplier-a@example.com" });
    const supplier = created(response);
    expect(response.location).toBe(`/api/suppliers/${supplier.id}`);
    expect(supplier).toMatchObject({ code: "SUP-A", isActive: true });
    expect(ok(await t.client.put(`/api/suppliers/${supplier.id}`, { name: "Supplier AA" }))).toMatchObject({
      name: "Supplier AA",
      email: null,
    });
    expect((await t.client.getOk("/api/suppliers?search=aa")).items.map((s: any) => s.code)).toEqual(["SUP-A"]);
    problem(await t.client.post("/api/suppliers", { code: "SUP-A", name: "Again" }), 409);
    expect(fieldErrors(problem(await t.client.post("/api/suppliers", { code: "B", name: "B", email: "b" }), 400), "email")).not.toEqual([]);
  });

  it("take no new items or orders while inactive", async () => {
    const item = await t.api.item(0);
    ok(await t.client.post(`/api/suppliers/${item.supplierId}/deactivate`));
    expect(problem(await t.api.postItem({ supplierId: item.supplierId }), 422).code).toBe("supplier_inactive");
    expect(problem(await t.api.postOrder(item.supplierId, [item.id, 100]), 422).code).toBe("supplier_inactive");
    expect((await t.client.getOk("/api/suppliers?isActive=false")).items).toHaveLength(1);
    ok(await t.client.post(`/api/suppliers/${item.supplierId}/activate`));
    await t.api.order(item.supplierId, [item.id, 100]);
  });

  it("have a delivery performance", async () => {
    const item = await t.api.item(0);
    const [early, late] = [await t.api.order(item.supplierId, [item.id, 100]), await t.api.order(item.supplierId, [item.id, 100])];
    t.goToDay(8);
    ok(await t.api.step(early.id, "receive"));
    t.goToDay(14);
    ok(await t.api.step(late.id, "receive"));
    const url = `/api/suppliers/${item.supplierId}/performance`;
    expect(await t.client.getOk(url)).toMatchObject({ orders: 2, onTime: 50, averageLeadTime: 11, longestLeadTime: 14 });
    expect(await t.client.getOk(`${url}?to=2026-03-25`)).toMatchObject({ from: "2025-03-26", orders: 1, onTime: 100 });
  });
});

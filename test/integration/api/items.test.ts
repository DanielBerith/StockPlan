import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("items", () => {
  let t: TestApp;
  let supplierId: number;

  beforeAll(async () => {
    t = await startApp();
    supplierId = (await t.api.supplier()).id;
  });

  afterAll(async () => {
    await t.close();
  });

  it("are created with defaults for how they are planned", async () => {
    const item = created(await t.client.post("/api/items", { code: "bolt", name: "Bolt", supplierId, unitCost: 0.125, leadTimeDays: 7 }));
    expect(item).toMatchObject({
      code: "BOLT",
      unit: "pcs",
      minimumOrder: 1,
      orderMultiple: 1,
      usageDays: 90,
      coverDays: 30,
      serviceLevel: 95,
    });
    expect(item).toMatchObject({ onHand: 0, isLow: false, isOut: true, plan: { reorderPoint: 0, suggested: 0 } });
    problem(await t.api.postItem({ code: "BOLT", supplierId }), 409);
    problem(await t.api.postItem({ supplierId: 99_999 }), 404);
  });

  it.each([
    [{ code: "a b" }, "code"],
    [{ unitCost: -0.5 }, "unitCost"],
    [{ unitCost: 0.00001 }, "unitCost"],
    [{ leadTimeDays: 1.5 }, "leadTimeDays"],
    [{ minimumOrder: 0 }, "minimumOrder"],
    [{ orderMultiple: "ten" }, "orderMultiple"],
    [{ serviceLevel: 50 }, "serviceLevel"],
    [{ usageDays: 731 }, "usageDays"],
  ])("refuse %o", async (overrides, field) => {
    const body = problem(await t.api.postItem({ supplierId, ...overrides }), 400);
    expect(fieldErrors(body, field), JSON.stringify(body.errors)).not.toEqual([]);
  });

  it("are planned anew when their rules change", async () => {
    const item = await t.api.item(40);
    expect((await t.api.getItem(item.id)).isLow).toBe(false);
    const details = { name: "Filter", supplierId: item.supplierId, unitCost: 2.5, leadTimeDays: 10, fixedSafetyStock: 40 };
    expect(ok(await t.client.put(`/api/items/${item.id}`, details))).toMatchObject({
      isLow: true,
      plan: { reorderPoint: 40, suggested: 1 },
    });
    const other = await t.api.supplier();
    ok(await t.client.post(`/api/suppliers/${other.id}/deactivate`));
    expect(problem(await t.client.put(`/api/items/${item.id}`, { ...details, supplierId: other.id }), 422).code).toBe("supplier_inactive");
  });

  it("show what other rules would do without changing anything", async () => {
    const { id } = await t.api.item(30);
    expect(await t.client.getOk(`/api/items/${id}/plan?minimumOrder=10&orderMultiple=40`)).toMatchObject({
      reorderPoint: 30,
      suggested: 40,
    });
    expect((await t.api.getItem(id)).plan.suggested).toBe(100);
    expect(fieldErrors(problem(await t.client.get(`/api/items/${id}/plan?serviceLevel=100`), 400), "serviceLevel")).not.toEqual([]);
  });

  it("can't be received or ordered while inactive, but can be used up", async () => {
    const item = await t.api.item(50);
    expect(ok(await t.client.post(`/api/items/${item.id}/deactivate`)).isActive).toBe(false);
    expect(problem(await t.api.move(item.id, "receive", { quantity: 1 }), 422).code).toBe("item_inactive");
    expect(problem(await t.api.postOrder(item.supplierId, [item.id, 100]), 422).code).toBe("item_inactive");
    t.events.clear();
    await t.api.issue(item.id, 50);
    expect(t.events.events).toEqual([]);
    expect((await t.client.getOk(`/api/suggestions?supplierId=${item.supplierId}`)).items).toEqual([]);
  });

  it("are listed by search, supplier and stock level", async () => {
    const low = await t.api.item(30, { code: "LIST-LOW" });
    await t.api.item(0, { code: "LIST-OUT", supplierId: low.supplierId });
    await t.api.item(90, { code: "LIST-OK", supplierId: low.supplierId });
    const codes = async (query: string) => (await t.client.getOk(`/api/items?search=list-&${query}`)).items.map((i: any) => i.code);
    expect(await codes(`supplierId=${low.supplierId}`)).toEqual(["LIST-LOW", "LIST-OK", "LIST-OUT"]);
    expect(await codes("isOut=true")).toEqual(["LIST-OUT"]);
    expect(await codes("isLow=true&isOut=false")).toEqual(["LIST-LOW"]);
    expect(await codes("isActive=false")).toEqual([]);
    expect(await codes("pageSize=1&page=3")).toEqual(["LIST-OUT"]);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SystemActor } from "../../../src/application/common/ports.js";
import { DailyJob } from "../../../src/infrastructure/jobs/daily-job.js";
import { created, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("reorder planning", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const suggestions = async (query = "") => (await t.client.getOk(`/api/suggestions?${query}`)).items;
  const convert = (...lines: object[]) => t.client.post("/api/suggestions/order", { lines });

  it("works out the reorder point from the usage in the window", async () => {
    const { id } = await t.api.item(500, { fixedSafetyStock: null, usageDays: 20 });
    for (let day = 0; day < 10; day++) {
      t.goToDay(day);
      await t.api.issue(id, day % 2 === 0 ? 6 : 10);
    }
    t.goToDay(10);
    expect((await t.api.getItem(id)).plan).toMatchObject({
      averageUsage: 8,
      safetyStock: 11,
      reorderPoint: 91,
      daysOfStock: 52,
      suggested: 0,
    });
    t.goToDay(25);
    expect((await t.api.getItem(id)).plan).toMatchObject({ averageUsage: 2.1 });
  });

  it("suggests what to order, the most urgent first", async () => {
    const calm = await t.api.item(20, { code: "CALM" });
    const urgent = await t.api.item(60, { code: "URGENT" });
    await t.api.item(90, { code: "FINE" });
    await t.api.issue(urgent.id, 50);
    t.goToDay(10);
    const found = await suggestions();
    expect(found.map((s: any) => [s.itemCode, s.reorderPoint, s.daysOfStock, s.suggested, s.cost])).toEqual([
      ["URGENT", 80, 2, 250, 625],
      ["CALM", 30, null, 100, 250],
    ]);
    expect((await suggestions(`supplierId=${calm.supplierId}`)).map((s: any) => s.itemCode)).toEqual(["CALM"]);
    expect(await suggestions("pageSize=1&page=2")).toMatchObject([{ itemCode: "CALM" }]);
  });

  it("turns suggestions into one order per supplier", async () => {
    const a = await t.api.item(10);
    const b = await t.api.item(10, { supplierId: a.supplierId });
    const c = await t.api.item(10);
    const orders = created(await convert({ itemId: a.id }, { itemId: b.id, quantity: 200 }, { itemId: c.id }));
    expect(orders.map((o: any) => [o.number, o.supplierId, o.lines.map((l: any) => l.quantity)])).toEqual([
      ["PO-000001", a.supplierId, [100, 200]],
      ["PO-000002", c.supplierId, [100]],
    ]);
    expect(await suggestions()).toEqual([]);
    expect(problem(await convert({ itemId: a.id }), 422).code).toBe("nothing_suggested");
  });

  it("orders nothing when one of the lines is wrong", async () => {
    const [a, b] = [await t.api.item(10), await t.api.item(10)];
    expect(problem(await convert({ itemId: a.id }, { itemId: b.id, quantity: 20 }), 422).code).toBe("quantity_not_orderable");
    expect((await t.client.getOk("/api/orders")).items).toEqual([]);
    problem(await convert({ itemId: 99_999 }), 404);
    problem(await convert(), 400);
  });

  it("reports an item that gets low and one that runs out", async () => {
    const { id, code } = await t.api.item(100);
    t.events.clear();
    await t.api.issue(id, 70);
    expect(t.events.events).toMatchObject([
      { type: "ItemBelowReorderPoint", itemId: id, itemCode: code, reorderPoint: 30, onHand: 30, suggested: 100 },
    ]);
    await t.api.issue(id, 10);
    await t.api.issue(id, 20);
    expect(t.events.events.map((e) => e.type)).toEqual(["ItemBelowReorderPoint", "ItemOutOfStock"]);
  });

  it("finds in the daily check that usage made an item low", async () => {
    const { id } = await t.api.item(100);
    t.events.clear();
    await t.api.issue(id, 40);
    expect(t.events.events).toEqual([]);
    const log: string[] = [];
    const job = new DailyJob({
      name: "Stock check",
      clock: t.clock,
      minuteOfDay: 180,
      work: async () => `${(await t.app.services.planning.check(SystemActor)).low} low`,
      logger: { info: (message) => log.push(message), error: (message) => log.push(message) },
    });
    job.start();
    await t.clock.advanceTo(new Date("2026-03-17T03:00:00Z"));
    job.stop();
    expect(log).toEqual(["Stock check: 0 low", "Stock check: 1 low"]);
    expect(t.events.received("ItemBelowReorderPoint")).toMatchObject([{ itemId: id, reorderPoint: 430 }]);
    expect((await t.client.getOk(`/api/audit?entityType=Item&entityId=${id}&actor=system`)).items).toHaveLength(1);
  });

  it("projects the stock with the orders to come", async () => {
    const { id, supplierId } = await t.api.item(60, { leadTimeDays: 3 });
    await t.api.issue(id, 20);
    t.goToDay(2);
    await t.api.order(supplierId, [id, 100]);
    const projection = await t.client.getOk(`/api/items/${id}/projection?days=4`);
    expect(projection).toMatchObject({ itemId: id, averageUsage: 10, reorderPoint: 60, runsOutOn: null });
    expect(projection.days.map((d: any) => d.onHand)).toEqual([30, 20, 110, 100]);
    expect((await t.client.getOk(`/api/items/${id}/projection`)).runsOutOn).toBe("2026-04-01");
  });

  it("finds stock that nobody uses", async () => {
    const used = await t.api.item(100);
    const slow = await t.api.item(100, { code: "SLOW" });
    await t.api.item(100, { code: "NEVER", unitCost: 9 });
    await t.api.item(0);
    await t.api.issue(slow.id, 10);
    t.goToDay(60);
    const wrong = await t.api.issue(slow.id, 10);
    ok(await t.api.reverse(wrong.id), 201);
    await t.api.issue(used.id, 1);
    await t.api.item(100, { code: "NEW" });
    const idle = async (days: number) =>
      (await t.client.getOk(`/api/idle-stock?days=${days}`)).items.map((i: any) => [i.itemCode, i.value, i.lastIssuedOn]);
    expect(await idle(60)).toEqual([
      ["NEVER", 900, null],
      ["SLOW", 225, "2026-03-16"],
    ]);
    expect(await idle(61)).toEqual([]);
  });

  it("values the stock per supplier", async () => {
    const a = await t.api.item(100, { unitCost: 2 });
    const b = await t.api.item(10, { unitCost: 50, minimumOrder: 1, orderMultiple: 1 });
    await t.api.order(b.supplierId, [b.id, 3]);
    ok(await t.client.post(`/api/items/${(await t.api.item(99)).id}/deactivate`));
    const report = await t.client.getOk("/api/stock-value");
    expect(report).toMatchObject({ items: 2, low: 1, out: 0, value: 700, onOrder: 150 });
    expect(report.suppliers.map((s: any) => [s.supplierId, s.items, s.value])).toEqual([
      [b.supplierId, 1, 500],
      [a.supplierId, 1, 200],
    ]);
  });
});

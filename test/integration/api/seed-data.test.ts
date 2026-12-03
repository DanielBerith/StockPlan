import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { OrderStatuses } from "../../../src/domain/orders/purchase-order.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp({ seed: true });
  });

  afterAll(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;

  it("has items that are fine, low and out of stock", async () => {
    const report = await t.client.getOk("/api/stock-value");
    expect([report.low > 0, report.out > 0, report.low < report.items]).toEqual([true, true, true]);
    expect((await items("/api/suggestions")).length).toBeGreaterThan(0);
  });

  it("has an order in every status and an overdue one", async () => {
    const statuses = new Set((await items("/api/orders?pageSize=100")).map((order) => order.status));
    expect([...statuses].sort()).toEqual([...OrderStatuses].sort());
    expect((await items("/api/orders?isOverdue=true")).length).toBeGreaterThan(0);
  });

  it("has every kind of movement and a reversal", async () => {
    for (const kind of ["Receipt", "Issue", "Adjustment"]) {
      expect((await items(`/api/movements?kind=${kind}`)).length).toBeGreaterThan(0);
    }
    const gloves = (await items("/api/items?search=gloves"))[0];
    const movements = await items(`/api/movements?itemId=${gloves.id}&kind=Issue&pageSize=100`);
    expect(movements.filter((m) => m.reversalOf !== null)).toHaveLength(1);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
  });

  it.each(["2026-01-01T00:00:00Z", "2028-02-29T23:59:00Z", "2027-12-31T06:00:00Z"])("loads on %s", async (now) => {
    const other = await startApp({ seed: true, now });
    expect(await other.client.getOk("/api/stock-value")).toMatchObject({ items: 6, out: 1 });
    await other.close();
  });
});

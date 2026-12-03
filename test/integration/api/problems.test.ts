import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fieldErrors, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("problem responses", () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it.each([
    "/api/suppliers/99999",
    "/api/suppliers/99999/performance",
    "/api/items/99999",
    "/api/items/99999/projection",
    "/api/orders/99999",
    "/api/orders/abc",
  ])("say %s was not found", async (url) => {
    expect(problem(await t.client.get(url), 404).detail).toMatch(/was not found\.$/);
  });

  it("say no endpoint answers an unknown route", async () => {
    expect(problem(await t.client.get("/api/nothing-here"), 404).detail).toBe("No endpoint answers GET /api/nothing-here.");
  });

  it.each([
    ["/api/items", '{"code":'],
    ["/api/orders", "[1,2]"],
  ])("call an unreadable body sent to %s a bad request", async (url, payload) => {
    problem(await t.client.raw("POST", url, payload), 400);
  });

  it("refuse a body that is not JSON", async () => {
    problem(await t.client.raw("POST", "/api/suppliers", "code=A", "application/x-www-form-urlencoded"), 415);
  });

  it.each([
    ["/api/suppliers?isActive=maybe", "isActive"],
    ["/api/suppliers/1/performance?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/items?isLow=2", "isLow"],
    ["/api/items?supplierId=0", "supplierId"],
    ["/api/items/1/projection?days=181", "days"],
    ["/api/movements?kind=Theft", "kind"],
    ["/api/movements?from=2026-03-02&to=2026-03-01", "to"],
    ["/api/orders?status=Lost", "status"],
    ["/api/orders?pageSize=101", "pageSize"],
    ["/api/suggestions?page=0", "page"],
    ["/api/audit?action=Moved", "action"],
  ])("name the field of a wrong filter in %s", async (url, field) => {
    expect(fieldErrors(problem(await t.client.get(url), 400), field)).not.toEqual([]);
  });

  it("give a code and a message for a broken rule", async () => {
    const { id } = await t.api.item(1);
    expect(problem(await t.api.move(id, "issue", { quantity: 2 }), 422)).toMatchObject({
      status: 422,
      title: "A business rule was broken.",
      code: "not_enough_stock",
      detail: expect.stringMatching(/^There is only 1 pcs of /),
    });
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("purchase orders", () => {
  let t: TestApp;
  let supplierId: number;
  let a: number;
  let b: number;

  beforeEach(async () => {
    t = await startApp();
    ({ id: a, supplierId } = await t.api.item(0, { code: "A" }));
    ({ id: b } = await t.api.item(0, { code: "B", supplierId, leadTimeDays: 21, minimumOrder: 1, orderMultiple: 1, unitCost: 10 }));
  });

  afterEach(async () => {
    await t.close();
  });

  const incoming = async (id: number) => (await t.api.getItem(id)).plan.incoming;

  it("count as incoming stock", async () => {
    const response = await t.api.postOrder(supplierId, [a, 100], [b, 3]);
    const order = created(response);
    expect(response.location).toBe(`/api/orders/${order.id}`);
    expect(order).toMatchObject({ number: "PO-000001", status: "Ordered", total: 280, promisedOn: "2026-04-06", isOverdue: false });
    expect(order.lines.map((l: any) => [l.itemCode, l.quantity, l.received, l.outstanding])).toEqual([
      ["A", 100, 0, 100],
      ["B", 3, 0, 3],
    ]);
    expect([await incoming(a), await incoming(b)]).toEqual([100, 3]);
    expect(await t.client.getOk(`/api/orders/${order.id}`)).toEqual(order);
  });

  it("follow the order quantities and the supplier of an item", async () => {
    expect(problem(await t.api.postOrder(supplierId, [a, 120]), 422).code).toBe("quantity_not_orderable");
    const other = await t.api.supplier();
    expect(problem(await t.api.postOrder(other.id, [a, 100]), 422).code).toBe("other_supplier");
    expect(problem(await t.api.postOrder(supplierId, [b, 1], [b, 2]), 422).code).toBe("duplicate_item");
    expect(Object.keys(problem(await t.api.postOrder(supplierId), 400).errors)).toEqual(["lines"]);
    expect(Object.keys(problem(await t.api.postOrder(supplierId, [a, 0]), 400).errors)).toEqual(["lines[0].quantity"]);
    problem(await t.api.postOrder(supplierId, [99_999, 1]), 404);
  });

  it("can be changed until something is delivered", async () => {
    const { id } = await t.api.order(supplierId, [a, 100]);
    const change = (...lines: object[]) => t.client.put(`/api/orders/${id}`, { lines });
    expect(ok(await change({ itemId: b, quantity: 7 })).lines).toMatchObject([{ itemCode: "B", quantity: 7 }]);
    expect([await incoming(a), await incoming(b), (await t.api.getItem(a)).isLow]).toEqual([0, 7, true]);
    expect(problem(await change({ itemId: a, quantity: 110 }), 422).code).toBe("quantity_not_orderable");
    ok(await t.api.step(id, "receive", { lines: [{ itemId: b, quantity: 1 }] }));
    expect(problem(await change({ itemId: b, quantity: 9 }), 422).code).toBe("order_started");
  });

  it("are received in part and then in full", async () => {
    const { id } = await t.api.order(supplierId, [a, 100], [b, 3]);
    const part = ok(await t.api.step(id, "receive", { lines: [{ itemId: a, quantity: 60 }] }));
    expect([part.status, part.lines[0].outstanding]).toEqual(["PartiallyReceived", 40]);
    expect([(await t.api.getItem(a)).onHand, await incoming(a)]).toEqual([60, 40]);
    expect(problem(await t.api.step(id, "receive", { lines: [{ itemId: a, quantity: 41 }] }), 422).code).toBe("more_than_ordered");
    t.goToDay(5);
    expect(ok(await t.api.step(id, "receive"))).toMatchObject({ status: "Received", completedOn: "2026-03-21" });
    expect([(await t.api.getItem(a)).onHand, (await t.api.getItem(b)).onHand, await incoming(a)]).toEqual([100, 3, 0]);
    const movements = (await t.client.getOk(`/api/movements?orderId=${id}`)).items;
    expect(movements.map((m: any) => [m.itemId, m.quantity, m.note])).toEqual([
      [b, 3, "PO-000001"],
      [a, 40, "PO-000001"],
      [a, 60, "PO-000001"],
    ]);
    expect(problem(await t.api.step(id, "receive"), 422).code).toBe("order_not_open");
  });

  it("expect a reversed receipt again", async () => {
    const { id } = await t.api.order(supplierId, [a, 100]);
    ok(await t.api.step(id, "receive"));
    const [receipt] = (await t.client.getOk(`/api/movements?orderId=${id}`)).items;
    ok(await t.api.reverse(receipt.id, "Counted wrong"), 201);
    expect(await t.client.getOk(`/api/orders/${id}`)).toMatchObject({ status: "Ordered", completedOn: null });
    expect([(await t.api.getItem(a)).onHand, await incoming(a)]).toEqual([0, 100]);
  });

  it("can be cancelled before the first delivery and closed after it", async () => {
    const first = await t.api.order(supplierId, [a, 100]);
    expect(problem(await t.api.step(first.id, "close", { reason: "Late" }), 409).detail).toBe(
      "Purchase order cannot move from Ordered to Closed.",
    );
    expect(ok(await t.api.step(first.id, "cancel", { reason: "Not needed" }))).toMatchObject({
      status: "Cancelled",
      closeReason: "Not needed",
    });
    const second = await t.api.order(supplierId, [a, 100]);
    ok(await t.api.step(second.id, "receive", { lines: [{ itemId: a, quantity: 10 }] }));
    problem(await t.api.step(second.id, "cancel", { reason: "Not needed" }), 409);
    expect(ok(await t.api.step(second.id, "close", { reason: "The rest is sold out" })).status).toBe("Closed");
    expect(await incoming(a)).toBe(0);
    expect(fieldErrors(problem(await t.api.step(second.id, "close"), 400), "reason")).not.toEqual([]);
  });

  it("are reported once when they are overdue", async () => {
    const { id, number } = await t.api.order(supplierId, [a, 100]);
    const overdue = async () => (await t.client.getOk("/api/orders?isOverdue=true")).items.map((o: any) => o.id);
    t.goToDay(10);
    expect([(await t.api.check()).overdueOrders, await overdue()]).toEqual([0, []]);
    t.goToDay(11);
    expect([(await t.api.check()).overdueOrders, (await t.api.check()).overdueOrders, await overdue()]).toEqual([1, 1, [id]]);
    expect(t.events.received("PurchaseOrderOverdue")).toMatchObject([{ orderId: id, orderNumber: number, expectedOn: "2026-03-26" }]);
    expect(ok(await t.api.step(id, "reschedule", { expectedOn: "2026-04-01" }))).toMatchObject({
      isOverdue: false,
      promisedOn: "2026-03-26",
    });
    expect(problem(await t.api.step(id, "reschedule", { expectedOn: "2026-03-01" }), 422).code).toBe("date_in_past");
  });

  it("are listed by supplier, item and status", async () => {
    const first = await t.api.order(supplierId, [a, 100]);
    const second = await t.api.order(supplierId, [b, 1]);
    ok(await t.api.step(second.id, "receive"));
    const ids = async (query: string) => (await t.client.getOk(`/api/orders?${query}`)).items.map((o: any) => o.id);
    expect(await ids(`supplierId=${supplierId}`)).toEqual([second.id, first.id]);
    expect(await ids(`itemId=${a}`)).toEqual([first.id]);
    expect(await ids("status=Received")).toEqual([second.id]);
    expect(await ids("supplierId=99")).toEqual([]);
  });
});

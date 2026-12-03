import { describe, expect, it } from "vitest";
import { InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { deliveryPerformance } from "../../../src/domain/orders/delivery-performance.js";
import { OrderStatuses, PurchaseOrder, type OrderStatus } from "../../../src/domain/orders/purchase-order.js";
import { brokenRule, line, Now, on, order } from "../support/test-data.js";

const received = (itemId: number, quantity: number) => ({ itemId, quantity });

const paths: Record<OrderStatus, (o: PurchaseOrder) => void> = {
  Ordered: () => {},
  PartiallyReceived: (o) => o.receive([received(1, 10)], Now),
  Received: (o) => o.receive(o.outstanding(), Now),
  Closed: (o) => {
    o.receive([received(1, 10)], Now);
    o.close("Short delivery");
  },
  Cancelled: (o) => o.cancel("Not needed"),
};

const at = (status: OrderStatus) => {
  const o = order();
  paths[status](o);
  return o;
};

describe("a purchase order", () => {
  it("has a number, a total and a date to expect it", () => {
    const o = order();
    expect(o.state).toMatchObject({
      number: "PO-000012",
      status: "Ordered",
      orderedOn: "2026-03-16",
      expectedOn: "2026-03-26",
      orderedBy: "user1",
    });
    expect([o.total, o.itemIds, o.outstanding()]).toEqual([210, [1, 2], [received(1, 100), received(2, 40)]]);
  });

  it("needs lines, each for another item", () => {
    expect(brokenRule(() => order([]))).toBe("line_count");
    expect(brokenRule(() => order(Array.from({ length: 101 }, (_, i) => line(i + 1, 1))))).toBe("line_count");
    expect(brokenRule(() => order([line(1, 10), line(1, 20)]))).toBe("duplicate_item");
  });

  it("can have its lines replaced before the first delivery", () => {
    const o = order();
    o.lines.forEach((l, i) => l.assignId(i + 1));
    o.change([line(2, 60, 2), line(3, 10, 4)]);
    expect(o.lines.map((l) => [l.id, l.state.itemId, l.state.quantity])).toEqual([
      [2, 2, 60],
      [0, 3, 10],
    ]);
    expect([o.total, brokenRule(() => o.change([]))]).toEqual([160, "line_count"]);
    o.receive([received(3, 1)], Now);
    expect(brokenRule(() => o.change([line(2, 60)]))).toBe("order_started");
  });

  it("is received in parts until it is complete", () => {
    const o = order();
    o.receive([received(1, 60)], on("2026-03-20"));
    expect([o.state.status, o.state.completedOn, o.outstanding()]).toEqual(["PartiallyReceived", null, [received(1, 40), received(2, 40)]]);
    o.receive([received(1, 40)], on("2026-03-21"));
    expect(o.state.status).toBe("PartiallyReceived");
    o.receive([received(2, 40)], on("2026-03-25"));
    expect([o.state.status, o.state.completedOn, o.outstanding()]).toEqual(["Received", "2026-03-25", []]);
  });

  it("can't receive more than was ordered, or something else", () => {
    const o = order();
    o.receive([received(2, 30)], Now);
    expect(() => o.receive([received(2, 11)], Now)).toThrow("Only 10 of item 2 are still to come on PO-000012.");
    expect(brokenRule(() => o.receive([received(2, 11)], Now))).toBe("more_than_ordered");
    expect(brokenRule(() => o.receive([received(3, 1)], Now))).toBe("item_not_ordered");
  });

  it("can take a receipt back, which opens it again", () => {
    const o = at("Received");
    o.takeBack(received(2, 40), Now);
    expect([o.state.status, o.state.completedOn]).toEqual(["PartiallyReceived", null]);
    o.takeBack(received(1, 100), Now);
    expect(o.state.status).toBe("Ordered");
    expect(brokenRule(() => at("Closed").takeBack(received(1, 10), Now))).toBe("order_closed");
  });

  const allowed: Partial<Record<OrderStatus, OrderStatus[]>> = { Ordered: ["Cancelled"], PartiallyReceived: ["Closed"] };
  it.each(OrderStatuses.flatMap((from) => (["Cancelled", "Closed"] as const).map((to) => [from, to] as const)))(
    "that is %s moves to %s only when allowed",
    (from, to) => {
      const o = at(from);
      const move = () => (to === "Cancelled" ? o.cancel("Reason") : o.close("Reason"));
      if (allowed[from]?.includes(to)) {
        move();
        expect(o.state).toMatchObject({ status: to, closeReason: "Reason" });
      } else {
        expect(move).toThrow(InvalidStatusTransitionError);
        expect(o.state.status).toBe(from);
      }
    },
  );

  it("needs a reason to end early", () => {
    const o = order();
    expect(brokenRule(() => o.cancel(" "))).toBe("required");
    expect(o.state.status).toBe("Ordered");
  });

  it.each(["Received", "Closed", "Cancelled"] as const)("expects nothing more once %s", (status) => {
    const o = at(status);
    expect(brokenRule(() => o.receive([received(1, 1)], Now))).toBe("order_not_open");
    expect(brokenRule(() => o.reschedule("2026-04-10", Now))).toBe("order_not_open");
    expect(o.isOverdue("2026-12-31")).toBe(false);
  });

  it("reports once that it is overdue, and again after a new date passes", () => {
    const o = order();
    o.reportOverdue(on("2026-03-26"));
    expect(o.dequeueEvents()).toEqual([]);
    o.reportOverdue(on("2026-03-27"));
    o.reportOverdue(on("2026-03-28"));
    expect(o.dequeueEvents()).toMatchObject([
      { type: "PurchaseOrderOverdue", orderId: 5, orderNumber: "PO-000012", supplierId: 3, expectedOn: "2026-03-26" },
    ]);
    expect(brokenRule(() => o.reschedule("2026-03-27", on("2026-03-28")))).toBe("date_in_past");
    o.reschedule("2026-04-02", on("2026-03-28"));
    expect([o.state.promisedOn, o.state.expectedOn]).toEqual(["2026-03-26", "2026-04-02"]);
    o.reportOverdue(on("2026-04-03"));
    expect(o.dequeueEvents()).toHaveLength(1);
  });
});

describe("the performance of a supplier", () => {
  const delivery = (orderedOn: string, promisedOn: string, completedOn: string) => ({ orderedOn, promisedOn, completedOn });

  it("compares deliveries with the promised dates", () => {
    const deliveries = [
      delivery("2026-01-01", "2026-01-08", "2026-01-08"),
      delivery("2026-01-10", "2026-01-17", "2026-01-21"),
      delivery("2026-02-01", "2026-02-08", "2026-02-05"),
    ];
    expect(deliveryPerformance(deliveries)).toEqual({ orders: 3, onTime: 66.7, averageLeadTime: 7.3, longestLeadTime: 11 });
  });

  it("is unknown without deliveries", () => {
    expect(deliveryPerformance([])).toEqual({ orders: 0, onTime: null, averageLeadTime: null, longestLeadTime: null });
  });
});

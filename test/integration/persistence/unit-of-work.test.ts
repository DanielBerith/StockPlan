import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConflictError } from "../../../src/application/common/errors.js";
import { found, type Repositories } from "../../../src/application/repositories.js";
import { Item } from "../../../src/domain/items/item.js";
import { PurchaseOrder } from "../../../src/domain/orders/purchase-order.js";
import { Supplier } from "../../../src/domain/suppliers/supplier.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";
import { applyMigrations, openDatabase, type AppDatabase } from "../../../src/infrastructure/persistence/database.js";
import { createRepositories } from "../../../src/infrastructure/persistence/repositories.js";
import { SqliteUnitOfWork } from "../../../src/infrastructure/persistence/unit-of-work.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { EventRecorder } from "../support/client.js";
import { StartTime } from "../support/harness.js";

const details = { name: "Supplier A", email: null };

describe("the unit of work", () => {
  let database: AppDatabase;
  let uow: SqliteUnitOfWork<Repositories>;
  let recorder: EventRecorder;

  beforeEach(async () => {
    database = openDatabase(":memory:");
    applyMigrations(database);
    const events = new EventDispatcher();
    recorder = new EventRecorder();
    events.register("PurchaseOrderOverdue", recorder.handle);
    uow = new SqliteUnitOfWork<Repositories>(database, new ManualClock(StartTime), events, createRepositories);
    await uow.write("user1", (tx) => void tx.suppliers.add(Supplier.create("SUP-A", details, tx.now)));
  });

  afterEach(() => {
    database.close();
  });

  const audits = () => uow.read((tx) => tx.audit.list({}).totalCount);

  function overdueOrder(now: Date): PurchaseOrder {
    const order = PurchaseOrder.place(1, 1, [{ itemId: 1, quantity: 5, unitCost: 1 }], "2026-03-01", "user1", now);
    order.reportOverdue(now);
    return order;
  }

  it("undoes everything and publishes nothing when the work fails", async () => {
    const work = uow.write("user1", (tx) => {
      tx.suppliers.add(Supplier.create("SUP-B", details, tx.now));
      tx.save();
      throw new Error("Stopped halfway.");
    });
    await expect(work).rejects.toThrow("Stopped halfway.");
    expect(uow.read((tx) => tx.suppliers.codeTaken("SUP-B"))).toBe(false);
    expect([audits(), recorder.events]).toEqual([1, []]);
  });

  it("refuses a record that points nowhere", async () => {
    await expect(uow.write("user1", (tx) => void tx.orders.add(overdueOrder(tx.now)))).rejects.toThrow();
    expect([uow.read((tx) => tx.orders.count()), recorder.events]).toEqual([0, []]);
  });

  it("publishes events once the work is saved, with the new id", async () => {
    await uow.write("user1", (tx) => {
      const planning = { leadTimeDays: 5, minimumOrder: 1, orderMultiple: 1, coverDays: 0, serviceLevel: 95, fixedSafetyStock: null };
      tx.items.add(Item.create("BOLT", { name: "Bolt", unit: "pcs", supplierId: 1, unitCost: 1, usageDays: 30, ...planning }, tx.now));
      tx.save();
      tx.orders.add(overdueOrder(tx.now));
      expect(recorder.events).toEqual([]);
    });
    expect(recorder.received("PurchaseOrderOverdue")).toMatchObject([{ orderId: 1, orderNumber: "PO-000001" }]);
  });

  it("refuses to save over a newer version", async () => {
    const work = uow.write("user1", (tx) => {
      const supplier = found(tx.suppliers.get(1), "Supplier", 1);
      database.db.run(sql`update suppliers set version = version + 1 where id = 1`);
      supplier.update({ ...details, name: "Supplier AA" });
    });
    await expect(work).rejects.toThrow(ConflictError);
    expect(uow.read((tx) => tx.suppliers.get(1)?.state.name)).toBe("Supplier A");
  });

  it("reports a duplicate key as a conflict", async () => {
    const work = uow.write("user1", (tx) => void tx.suppliers.add(Supplier.create("SUP-A", details, tx.now)));
    await expect(work).rejects.toThrow("A record with the same key already exists.");
  });

  it("writes nothing for a record that did not change", async () => {
    await uow.write("user1", (tx) => found(tx.suppliers.get(1), "Supplier", 1).update(details));
    expect([audits(), uow.read((tx) => tx.suppliers.get(1)?.version)]).toEqual([1, 1]);
  });

  it("gives one instance per record in a transaction", () => {
    uow.read((tx) => expect(tx.suppliers.get(1)).toBe(tx.suppliers.list({}).items[0]));
  });
});

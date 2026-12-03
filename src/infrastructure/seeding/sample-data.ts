import { SystemActor, type Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { addDays, atTime, dateOf } from "../../domain/common/dates.js";
import { ManualClock } from "../time/clocks.js";

const buyer = "user1";
const storekeeper = "user2";
const HistoryDays = 120;

interface SampleItem {
  code: string;
  name: string;
  supplier: string;
  unitCost: number;
  leadTimeDays: number;
  minimumOrder: number;
  orderMultiple: number;
  opening: number;
  /** Issued every <every> days. */
  issue: number;
  every: number;
}

const sampleItems: SampleItem[] = [
  {
    code: "BOLT-M8",
    name: "Bolt M8",
    supplier: "SUP-A",
    unitCost: 0.12,
    leadTimeDays: 7,
    minimumOrder: 500,
    orderMultiple: 100,
    opening: 5_000,
    issue: 130,
    every: 2,
  },
  {
    code: "NUT-M8",
    name: "Nut M8",
    supplier: "SUP-A",
    unitCost: 0.05,
    leadTimeDays: 7,
    minimumOrder: 500,
    orderMultiple: 100,
    opening: 12_000,
    issue: 130,
    every: 2,
  },
  {
    code: "FILTER-20",
    name: "Filter 20 cm",
    supplier: "SUP-B",
    unitCost: 38.5,
    leadTimeDays: 14,
    minimumOrder: 10,
    orderMultiple: 5,
    opening: 95,
    issue: 3,
    every: 4,
  },
  {
    code: "BELT-110",
    name: "Drive belt 110 cm",
    supplier: "SUP-B",
    unitCost: 62,
    leadTimeDays: 21,
    minimumOrder: 4,
    orderMultiple: 1,
    opening: 20,
    issue: 2,
    every: 10,
  },
  {
    code: "OIL-5L",
    name: "Machine oil 5 l",
    supplier: "SUP-C",
    unitCost: 27.9,
    leadTimeDays: 5,
    minimumOrder: 12,
    orderMultiple: 12,
    opening: 60,
    issue: 1,
    every: 2,
  },
  {
    code: "GLOVES-L",
    name: "Work gloves, large",
    supplier: "SUP-C",
    unitCost: 4.2,
    leadTimeDays: 10,
    minimumOrder: 50,
    orderMultiple: 50,
    opening: 400,
    issue: 12,
    every: 3,
  },
];

/** Replays four months of receipts, issues and orders, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).items.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const past = new ManualClock(atTime(addDays(today, -HistoryDays), 7));
  const { suppliers, items, stock, orders, planning } = servicesAt(past);

  const supplierIds = new Map<string, number>();
  for (const letter of ["A", "B", "C", "D"]) {
    const request = { code: `SUP-${letter}`, name: `Supplier ${letter}`, email: `supplier-${letter.toLowerCase()}@example.com` };
    supplierIds.set(request.code, (await suppliers.create(buyer, request)).id);
  }
  await suppliers.setActive(buyer, supplierIds.get("SUP-D") ?? 0, false);

  const ids = new Map<string, number>();
  for (const { code, name, supplier, unitCost, leadTimeDays, minimumOrder, orderMultiple, opening } of sampleItems) {
    const supplierId = supplierIds.get(supplier);
    const request = { code, name, supplierId, unitCost, leadTimeDays, minimumOrder, orderMultiple, usageDays: 60 };
    const { id } = await items.create(buyer, request);
    ids.set(code, id);
    await stock.receive(storekeeper, id, { quantity: opening, note: "Opening stock" });
  }
  const idOf = (code: string) => ids.get(code) ?? 0;

  for (let day = 1; day < HistoryDays; day++) {
    past.set(atTime(addDays(today, day - HistoryDays), 10));
    for (const { code, issue, every } of sampleItems) {
      const available = items.get(idOf(code)).onHand;
      if (day % every === 0 && available > 0) {
        await stock.issue(storekeeper, idOf(code), { quantity: Math.min(available, issue), note: `Job ${1000 + day}` });
      }
    }
    if (day === 45) {
      const wrong = await stock.issue(storekeeper, idOf("GLOVES-L"), { quantity: 40, note: "Job 1045" });
      await stock.reverse(storekeeper, wrong.id, { note: "Issued twice" });
      await stock.count(storekeeper, idOf("NUT-M8"), { counted: items.get(idOf("NUT-M8")).onHand - 35, note: "Yearly count" });
    }
    // The belt runs out because nobody orders it, and one late order is still open today.
    const restock = day === 60 || day === 100 ? planning.suggestions({ pageSize: 100 }).items.filter((s) => s.itemCode !== "BELT-110") : [];
    if (restock.length > 0) {
      await planning.order(buyer, { lines: restock.map((s) => ({ itemId: s.itemId })) });
    }
    if (day === 75 || day === 110) {
      const open = orders.list({ status: "Ordered", pageSize: 100 }).items;
      for (const order of day === 75 ? open : open.slice(1)) {
        await orders.receive(storekeeper, order.id, {});
      }
    }
    await planning.check(SystemActor);
  }

  const now = servicesAt(clock);
  const order = (supplier: string, code: string, quantity: number) =>
    now.orders.place(buyer, { supplierId: supplierIds.get(supplier), lines: [{ itemId: idOf(code), quantity }] });
  const partial = await order("SUP-C", "GLOVES-L", 200);
  await now.orders.receive(storekeeper, partial.id, { lines: [{ itemId: idOf("GLOVES-L"), quantity: 50 }] });
  const cancelled = await order("SUP-A", "NUT-M8", 500);
  await now.orders.cancel(buyer, cancelled.id, { reason: "Ordered for the wrong item" });
  const short = await order("SUP-C", "OIL-5L", 24);
  await now.orders.receive(storekeeper, short.id, { lines: [{ itemId: idOf("OIL-5L"), quantity: 12 }] });
  await now.orders.close(buyer, short.id, { reason: "The supplier can't deliver the rest" });
  await now.planning.check(SystemActor);
  return true;
}

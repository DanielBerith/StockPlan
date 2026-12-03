import { SystemActor } from "../application/common/ports.js";
import type { ItemBelowReorderPoint, ItemOutOfStock } from "../domain/items/item.js";
import type { PurchaseOrderOverdue } from "../domain/orders/purchase-order.js";
import { DailyJob } from "../infrastructure/jobs/daily-job.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText, readTimeOfDay } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5094, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "stockplan.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const jobEnabled = readBoolean(env, "DAILY_JOB_ENABLED", true);
const minuteOfDay = readTimeOfDay(env, "DAILY_JOB_TIME", "03:00");
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, services, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<ItemBelowReorderPoint>("ItemBelowReorderPoint", (e) => server.log.info(`Item ${e.itemCode} is low; order ${e.suggested}.`));
events.register<ItemOutOfStock>("ItemOutOfStock", (e) => server.log.info(`Item ${e.itemCode} is out of stock; ${e.incoming} on order.`));
events.register<PurchaseOrderOverdue>("PurchaseOrderOverdue", (e) =>
  server.log.info(`Order ${e.orderNumber} was expected on ${e.expectedOn}.`),
);

if (jobEnabled) {
  const job = new DailyJob({
    name: "Stock check",
    clock,
    minuteOfDay,
    work: async () => {
      const check = await services.planning.check(SystemActor);
      return `${check.low} items low, ${check.out} out of stock, ${check.overdueOrders} orders overdue`;
    },
    logger: { info: (message) => server.log.info(message), error: (message, error) => server.log.error({ err: error }, message) },
  });
  job.start();
  server.addHook("onClose", async () => job.stop());
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });

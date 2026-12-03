import { buildApp, type App } from "../../../src/api/app.js";
import { addDays } from "../../../src/domain/common/dates.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, uniqueCode, type ApiResponse } from "./client.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const StartTime = new Date("2026-03-16T09:00:00Z");
export const Today = "2026-03-16";
export const EventTypes = ["ItemBelowReorderPoint", "ItemOutOfStock", "PurchaseOrderOverdue"] as const;

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: StockApi;
  events: EventRecorder;
  /** Moves to the morning <days> days after the start. */
  goToDay(days: number): void;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  const goToDay = (days: number) => clock.set(new Date(`${addDays(Today, days)}T09:00:00Z`));
  return { app, clock, client, api: new StockApi(client), events, goToDay, close: () => app.server.close() };
}

/** Shortcuts for stocking and ordering items over HTTP. */
export class StockApi {
  readonly client: TestClient;

  constructor(client: TestClient) {
    this.client = client;
  }

  as(actor: string): StockApi {
    return new StockApi(this.client.as(actor));
  }

  async supplier(overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.client.post("/api/suppliers", { code: uniqueCode("S-"), name: "Supplier A", ...overrides }));
  }

  postItem(overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/items", {
      code: uniqueCode("I-"),
      name: "Filter",
      unitCost: 2.5,
      leadTimeDays: 10,
      minimumOrder: 100,
      orderMultiple: 50,
      fixedSafetyStock: 30,
      ...overrides,
    });
  }

  /** An item with stock, ordered per 50 from 100 up and low at 30 until it has been used. */
  async item(stock = 0, overrides: Record<string, unknown> = {}): Promise<any> {
    const supplierId = overrides["supplierId"] ?? (await this.supplier()).id;
    const item = created(await this.postItem({ ...overrides, supplierId }));
    if (stock > 0) {
      created(await this.move(item.id, "receive", { quantity: stock, note: "Opening stock" }));
    }
    return item;
  }

  move(itemId: number, action: "receive" | "issue" | "adjust" | "count", body: Record<string, unknown>): Promise<ApiResponse> {
    return this.client.post(`/api/items/${itemId}/${action}`, body);
  }

  async issue(itemId: number, quantity: number): Promise<any> {
    return created(await this.move(itemId, "issue", { quantity, note: "Job 1001" }));
  }

  reverse(movementId: number, note = "Entered twice"): Promise<ApiResponse> {
    return this.client.post(`/api/movements/${movementId}/reverse`, { note });
  }

  postOrder(supplierId: number, ...lines: [itemId: number, quantity: number][]): Promise<ApiResponse> {
    return this.client.post("/api/orders", { supplierId, lines: lines.map(([itemId, quantity]) => ({ itemId, quantity })) });
  }

  async order(supplierId: number, ...lines: [itemId: number, quantity: number][]): Promise<any> {
    return created(await this.postOrder(supplierId, ...lines));
  }

  step(orderId: number, action: "receive" | "reschedule" | "cancel" | "close", body: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/orders/${orderId}/${action}`, body);
  }

  async check(): Promise<any> {
    return ok(await this.client.post("/api/stock-checks"));
  }

  getItem(id: number): Promise<any> {
    return this.client.getOk(`/api/items/${id}`);
  }
}

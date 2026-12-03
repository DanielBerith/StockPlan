import type { FastifyInstance } from "fastify";
import type { Services } from "../../application/services.js";
import { actorOf, created, idParam } from "../http.js";

export function supplierRoutes(app: FastifyInstance, { suppliers }: Services): void {
  const base = "/api/suppliers";
  app.get(base, async (request) => suppliers.list(request.query));
  app.get(`${base}/:id`, async (request) => suppliers.get(idParam(request)));
  app.get(`${base}/:id/performance`, async (request) => suppliers.performance(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await suppliers.create(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => suppliers.update(actorOf(request), idParam(request), request.body));
  app.post(`${base}/:id/activate`, async (request) => suppliers.setActive(actorOf(request), idParam(request), true));
  app.post(`${base}/:id/deactivate`, async (request) => suppliers.setActive(actorOf(request), idParam(request), false));
}

export function itemRoutes(app: FastifyInstance, { items, stock, planning }: Services): void {
  const base = "/api/items";
  const one = `${base}/:id`;
  app.get(base, async (request) => items.list(request.query));
  app.get(one, async (request) => items.get(idParam(request)));
  app.get(`${one}/projection`, async (request) => planning.projection(idParam(request), request.query));
  app.get(`${one}/plan`, async (request) => items.tryRules(idParam(request), request.query));
  app.get(`${one}/history`, async (request) => items.history(idParam(request), request.query));
  app.post(base, async (request, reply) => created(reply, base, await items.create(actorOf(request), request.body)));
  app.put(one, async (request) => items.update(actorOf(request), idParam(request), request.body));
  app.post(`${one}/activate`, async (request) => items.setActive(actorOf(request), idParam(request), true));
  app.post(`${one}/deactivate`, async (request) => items.setActive(actorOf(request), idParam(request), false));

  for (const action of ["receive", "issue", "adjust", "count"] as const) {
    app.post(`${one}/${action}`, async (request, reply) =>
      reply.code(201).send(await stock[action](actorOf(request), idParam(request), request.body)),
    );
  }
  app.get("/api/movements", async (request) => stock.list(request.query));
  app.post("/api/movements/:id/reverse", async (request, reply) =>
    reply.code(201).send(await stock.reverse(actorOf(request), idParam(request), request.body)),
  );
}

export function orderRoutes(app: FastifyInstance, { orders, planning }: Services): void {
  const base = "/api/orders";
  app.get(base, async (request) => orders.list(request.query));
  app.get(`${base}/:id`, async (request) => orders.get(idParam(request)));
  app.post(base, async (request, reply) => created(reply, base, await orders.place(actorOf(request), request.body)));
  app.put(`${base}/:id`, async (request) => orders.change(actorOf(request), idParam(request), request.body));
  for (const action of ["receive", "reschedule", "cancel", "close"] as const) {
    app.post(`${base}/:id/${action}`, async (request) => orders[action](actorOf(request), idParam(request), request.body));
  }

  app.get("/api/suggestions", async (request) => planning.suggestions(request.query));
  app.post("/api/suggestions/order", async (request, reply) => reply.code(201).send(await planning.order(actorOf(request), request.body)));
  app.post("/api/stock-checks", async (request) => planning.check(actorOf(request)));
  app.get("/api/idle-stock", async (request) => planning.idleStock(request.query));
  app.get("/api/stock-value", async () => planning.stockValue());
}

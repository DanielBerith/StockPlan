import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { NotFoundError } from "../domain/common/errors.js";

export const ActorHeader = "x-actor";
export const AnonymousActor = "anonymous";

/** The acting user from the X-Actor header. It only labels audit entries and records; there is no authentication yet. */
export function actorOf(request: FastifyRequest): string {
  const header = request.headers[ActorHeader];
  const value = (Array.isArray(header) ? header[0] : header)?.trim();
  return value ? value.slice(0, 100) : AnonymousActor;
}

export function idParam(request: FastifyRequest, name = "id"): number {
  const raw = (request.params as Record<string, string | undefined>)[name] ?? "";
  if (!/^[1-9]\d{0,9}$/.test(raw)) {
    throw new NotFoundError("Resource", request.url.split("?")[0] ?? request.url);
  }
  return Number(raw);
}

export function created<T extends { id: number }>(reply: FastifyReply, basePath: string, body: T): FastifyReply {
  return reply.code(201).header("location", `${basePath}/${body.id}`).send(body);
}

/** An empty body counts as none, so actions can be posted without one; invalid JSON is a 400. */
export function registerJsonBodies(app: FastifyInstance): void {
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    const text = typeof body === "string" ? body : body.toString("utf8");
    if (text.trim() === "") {
      done(null, undefined);
      return;
    }
    try {
      done(null, JSON.parse(text));
    } catch {
      done(Object.assign(new Error("The body is not valid JSON."), { statusCode: 400 }), undefined);
    }
  });
}

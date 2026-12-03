import type { FastifyInstance } from "fastify";
import { expect } from "vitest";
import type { DomainEvent } from "../../../src/domain/common/entity.js";

export interface ApiResponse {
  status: number;
  body: any;
  location: string | undefined;
  contentType: string | undefined;
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

export class TestClient {
  readonly #app: FastifyInstance;
  readonly actor: string;

  constructor(app: FastifyInstance, actor = "user1") {
    this.#app = app;
    this.actor = actor;
  }

  as(actor: string): TestClient {
    return new TestClient(this.#app, actor);
  }

  get(url: string): Promise<ApiResponse> {
    return this.#send("GET", url);
  }

  post(url: string, body?: unknown): Promise<ApiResponse> {
    return this.#send("POST", url, body);
  }

  put(url: string, body?: unknown): Promise<ApiResponse> {
    return this.#send("PUT", url, body);
  }

  delete(url: string): Promise<ApiResponse> {
    return this.#send("DELETE", url);
  }

  /** Sends a body as written, for requests that are not valid JSON. */
  async raw(method: Method, url: string, payload: string, contentType = "application/json"): Promise<ApiResponse> {
    const response = await this.#app.inject({ method, url, payload, headers: { "x-actor": this.actor, "content-type": contentType } });
    return toResponse(response.statusCode, response.body, response.headers);
  }

  async getOk<T = any>(url: string): Promise<T> {
    return ok<T>(await this.get(url));
  }

  async #send(method: Method, url: string, body?: unknown): Promise<ApiResponse> {
    const response = await this.#app.inject({
      method,
      url,
      headers: { "x-actor": this.actor },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return toResponse(response.statusCode, response.body, response.headers);
  }
}

function toResponse(status: number, text: string, headers: Record<string, unknown>): ApiResponse {
  const location = headers["location"];
  const contentType = headers["content-type"];
  return {
    status,
    body: text ? JSON.parse(text) : undefined,
    location: typeof location === "string" ? location : undefined,
    contentType: typeof contentType === "string" ? contentType : undefined,
  };
}

export function ok<T = any>(response: ApiResponse, status = 200): T {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  return response.body as T;
}

export function created<T = any>(response: ApiResponse): T {
  return ok<T>(response, 201);
}

export function problem(response: ApiResponse, status: number): any {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  expect(response.contentType).toContain("application/problem+json");
  return response.body;
}

export function fieldErrors(body: any, field: string): string[] {
  return body?.errors?.[field] ?? [];
}

export class EventRecorder {
  readonly events: DomainEvent[] = [];

  readonly handle = (event: DomainEvent): void => {
    this.events.push(event);
  };

  received<E extends DomainEvent>(type: E["type"]): E[] {
    return this.events.filter((event) => event.type === type) as E[];
  }

  clear(): void {
    this.events.length = 0;
  }
}

export function uniqueCode(prefix: string): string {
  return `${prefix}${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

import type { FastifyInstance, FastifyReply } from "fastify";
import { ConflictError, RequestValidationError, type FieldErrors } from "../application/common/errors.js";
import { BusinessRuleError, InvalidStatusTransitionError, NotFoundError } from "../domain/common/errors.js";

export interface Problem {
  [extension: string]: unknown;
  type: string;
  title: string;
  status: number;
  detail?: string;
  code?: string;
  errors?: FieldErrors;
}

const types: Record<number, string> = {
  400: "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  404: "https://tools.ietf.org/html/rfc9110#section-15.5.5",
  409: "https://tools.ietf.org/html/rfc9110#section-15.5.10",
  413: "https://tools.ietf.org/html/rfc9110#section-15.5.14",
  415: "https://tools.ietf.org/html/rfc9110#section-15.5.16",
  422: "https://tools.ietf.org/html/rfc4918#section-11.2",
  500: "https://tools.ietf.org/html/rfc9110#section-15.6.1",
};

function problem(status: number, title: string, detail?: string, code?: string): Problem {
  const result: Problem = { type: types[status] ?? "about:blank", title, status };
  if (detail !== undefined) {
    result.detail = detail;
  }
  if (code !== undefined) {
    result.code = code;
  }
  return result;
}

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }
  return undefined;
}

export function toProblem(error: unknown): Problem | undefined {
  if (error instanceof RequestValidationError) {
    return { ...problem(400, "One or more validation errors occurred."), errors: error.errors };
  }
  if (error instanceof NotFoundError) {
    return problem(404, "Not found.", error.message);
  }
  if (error instanceof InvalidStatusTransitionError) {
    return problem(409, "Invalid status transition.", error.message, error.code);
  }
  if (error instanceof ConflictError) {
    return problem(409, "Conflict.", error.message);
  }
  if (error instanceof BusinessRuleError) {
    return { ...problem(422, error.title ?? "A business rule was broken.", error.message, error.code), ...error.extensions };
  }
  const status = statusCodeOf(error);
  if (status !== undefined && status >= 400 && status < 500) {
    return problem(status, "The request could not be read.", error instanceof Error ? error.message : undefined);
  }
  return undefined;
}

export function sendProblem(reply: FastifyReply, body: Problem): FastifyReply {
  return reply.code(body.status).type("application/problem+json").send(body);
}

export function registerProblemHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    const body = toProblem(error);
    if (body) {
      return sendProblem(reply, body);
    }
    request.log.error({ err: error }, "Unhandled error");
    return sendProblem(reply, problem(500, "An unexpected error occurred."));
  });

  app.setNotFoundHandler((request, reply) =>
    sendProblem(reply, problem(404, "Not found.", `No endpoint answers ${request.method} ${request.url.split("?")[0]}.`)),
  );
}

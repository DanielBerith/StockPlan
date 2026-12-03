import type { FastifyInstance } from "fastify";
import type { Paged } from "../../application/common/paging.js";
import type { AuditEntry } from "../../domain/auditing/audit-entry.js";

export interface AuditReader {
  list(query: unknown): Paged<AuditEntry>;
}

export function auditRoutes(app: FastifyInstance, audit: AuditReader): void {
  app.get("/api/audit", async (request) => audit.list(request.query));
}

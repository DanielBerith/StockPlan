import { z } from "zod";
import { AuditActions, type AuditAction, type AuditEntry } from "../../domain/auditing/audit-entry.js";
import type { DateOnly } from "../../domain/common/dates.js";
import type { Paged } from "../common/paging.js";
import type { Transaction, UnitOfWork } from "../common/ports.js";
import { checkDateRange, pagingShape, parse, query } from "../common/validation.js";

export interface AuditQuery {
  entityType?: string | undefined;
  entityId?: string | undefined;
  action?: AuditAction | undefined;
  actor?: string | undefined;
  from?: DateOnly | undefined;
  to?: DateOnly | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface AuditRepository {
  list(query: AuditQuery): Paged<AuditEntry>;
}

export interface AuditRepositories {
  audit: AuditRepository;
}

const auditQuery = z
  .object({
    entityType: query.text(100),
    entityId: query.text(50),
    action: query.oneOf(AuditActions),
    actor: query.text(100),
    from: query.date(),
    to: query.date(),
    ...pagingShape,
  })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export class AuditService<R extends AuditRepositories> {
  readonly #uow: UnitOfWork<R>;

  constructor(uow: UnitOfWork<R>) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<AuditEntry> {
    const filter = parse(auditQuery, input);
    return this.#uow.read((tx: Transaction<R>) => tx.audit.list(filter));
  }
}

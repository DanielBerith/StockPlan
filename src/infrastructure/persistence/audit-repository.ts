import { and, desc, eq, gte, lt, type SQL } from "drizzle-orm";
import type { AuditQuery, AuditRepository } from "../../application/audit/audit-service.js";
import { paged, pageWindow, type Paged } from "../../application/common/paging.js";
import type { AuditAction, AuditEntry } from "../../domain/auditing/audit-entry.js";
import { addDays, startOfDay } from "../../domain/common/dates.js";
import type { Db } from "./database.js";
import { countRows, equalsIgnoringCase } from "./repository.js";
import { auditEntries } from "./schema.js";

export class SqliteAuditRepository implements AuditRepository {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  list(query: AuditQuery): Paged<AuditEntry> {
    const conditions: SQL[] = [];
    if (query.entityType) {
      conditions.push(equalsIgnoringCase(auditEntries.entityType, query.entityType));
    }
    if (query.entityId) {
      conditions.push(eq(auditEntries.entityId, query.entityId));
    }
    if (query.action) {
      conditions.push(eq(auditEntries.action, query.action));
    }
    if (query.actor) {
      conditions.push(equalsIgnoringCase(auditEntries.actor, query.actor));
    }
    if (query.from) {
      conditions.push(gte(auditEntries.occurredAt, startOfDay(query.from).toISOString()));
    }
    if (query.to) {
      conditions.push(lt(auditEntries.occurredAt, startOfDay(addDays(query.to, 1)).toISOString()));
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const { page, size, offset } = pageWindow(query);
    const rows = this.#db
      .select()
      .from(auditEntries)
      .where(where)
      .orderBy(desc(auditEntries.occurredAt), desc(auditEntries.id))
      .limit(size)
      .offset(offset)
      .all();
    const items = rows.map((row): AuditEntry => ({
      id: row.id,
      entityType: row.entityType,
      entityId: row.entityId,
      action: row.action as AuditAction,
      summary: row.summary,
      changes: JSON.parse(row.changes) as Record<string, unknown>,
      actor: row.actor,
      occurredAt: new Date(row.occurredAt),
    }));
    return paged(items, page, size, countRows(this.#db, auditEntries, where));
  }
}

import { and, eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { ConflictError } from "../../application/common/errors.js";
import { summarize, type AuditAction } from "../../domain/auditing/audit-entry.js";
import type { AggregateRoot, DomainEvent, Entity } from "../../domain/common/entity.js";
import type { Db } from "./database.js";
import { auditEntries } from "./schema.js";

export type Row = Record<string, unknown>;
export type IdTable = SQLiteTable & { id: SQLiteColumn };
export type VersionedTable = IdTable & { version: SQLiteColumn };

export interface ChildRow {
  entity: Entity;
  row: Row;
}

/** An entity owned by an aggregate and stored in a table of its own. */
export interface ChildMapping<A> {
  readonly entityType: string;
  readonly table: IdTable;
  rows(aggregate: A): ChildRow[];
}

export interface AggregateMapping<A extends AggregateRoot> {
  readonly entityType: string;
  readonly table: VersionedTable;
  row(aggregate: A): Row;
  readonly children?: readonly ChildMapping<A>[];
}

interface Snapshot {
  root: Row;
  children: Map<ChildMapping<AggregateRoot>, Map<number, Row>>;
}

interface Tracked {
  aggregate: AggregateRoot;
  mapping: AggregateMapping<AggregateRoot>;
  snapshot: Snapshot | null;
  removed: boolean;
}

/**
 * Remembers the rows of every aggregate loaded or added in a transaction. On flush it writes what changed and an
 * audit entry for each insert, update and delete, so every state change is audited without the services having to
 * remember to do it.
 */
export class ChangeTracker {
  readonly #db: Db;
  readonly #actor: string;
  readonly #now: Date;
  readonly #readOnly: boolean;
  readonly #entries = new Map<AggregateRoot, Tracked>();
  readonly #identities = new Map<string, AggregateRoot>();
  readonly #events: DomainEvent[] = [];

  constructor(db: Db, actor: string, now: Date, readOnly = false) {
    this.#db = db;
    this.#actor = actor;
    this.#now = now;
    this.#readOnly = readOnly;
  }

  identity<A extends AggregateRoot>(mapping: AggregateMapping<A>, id: number, restore: () => A): A {
    const key = `${mapping.entityType}:${id}`;
    const existing = this.#identities.get(key);
    if (existing) {
      return existing as A;
    }
    const aggregate = restore();
    this.#identities.set(key, aggregate);
    this.track(aggregate, mapping);
    return aggregate;
  }

  track<A extends AggregateRoot>(aggregate: A, mapping: AggregateMapping<A>): A {
    if (!this.#entries.has(aggregate)) {
      const general = mapping as unknown as AggregateMapping<AggregateRoot>;
      this.#entries.set(aggregate, { aggregate, mapping: general, snapshot: snapshotOf(aggregate, general), removed: false });
    }
    return aggregate;
  }

  add<A extends AggregateRoot>(aggregate: A, mapping: AggregateMapping<A>): A {
    if (!aggregate.isNew) {
      throw new Error(`${mapping.entityType} ${aggregate.id} is already stored.`);
    }
    const general = mapping as unknown as AggregateMapping<AggregateRoot>;
    this.#entries.set(aggregate, { aggregate, mapping: general, snapshot: null, removed: false });
    return aggregate;
  }

  remove(aggregate: AggregateRoot): void {
    const entry = this.#entries.get(aggregate);
    if (!entry) {
      throw new Error(`Only a loaded ${aggregate.constructor.name} can be removed.`);
    }
    entry.removed = true;
  }

  flush(): void {
    for (const entry of [...this.#entries.values()]) {
      const changed = entry.removed || entry.snapshot === null || this.#hasChanges(entry);
      if (changed && this.#readOnly) {
        throw new Error("Changes cannot be saved in a read-only unit of work.");
      }
      if (entry.removed) {
        this.#delete(entry);
        this.#entries.delete(entry.aggregate);
        this.#identities.delete(`${entry.mapping.entityType}:${entry.aggregate.id}`);
      } else if (entry.snapshot === null) {
        this.#insert(entry);
      } else if (changed) {
        this.#update(entry, entry.snapshot);
      }
      this.#events.push(...entry.aggregate.dequeueEvents());
    }
  }

  takeEvents(): DomainEvent[] {
    return this.#events.splice(0, this.#events.length);
  }

  #hasChanges(entry: Tracked): boolean {
    const snapshot = entry.snapshot;
    if (!snapshot) {
      return true;
    }
    if (Object.keys(differences(snapshot.root, entry.mapping.row(entry.aggregate))).length > 0) {
      return true;
    }
    return this.#childrenChanged(entry, snapshot);
  }

  /** Owned items added, removed or changed; the aggregate's version moves on for these too. */
  #childrenChanged(entry: Tracked, snapshot: Snapshot): boolean {
    for (const child of entry.mapping.children ?? []) {
      const before = snapshot.children.get(child) ?? new Map<number, Row>();
      const now = child.rows(entry.aggregate);
      if (now.length !== before.size) {
        return true;
      }
      for (const { entity, row } of now) {
        const original = before.get(entity.id);
        if (entity.isNew || !original || Object.keys(differences(original, row)).length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  #insert(entry: Tracked): void {
    const { aggregate, mapping } = entry;
    const row = mapping.row(aggregate);
    const result = this.#db
      .insert(mapping.table)
      .values({ ...row, version: 1 } as never)
      .run();
    aggregate.assignId(Number(result.lastInsertRowid));
    aggregate.setVersion(1);
    this.#identities.set(`${mapping.entityType}:${aggregate.id}`, aggregate);
    this.#audit(mapping.entityType, aggregate.id, "Created", row);
    for (const child of mapping.children ?? []) {
      for (const { entity, row: childRow } of child.rows(aggregate)) {
        this.#insertChild(child, entity, childRow);
      }
    }
    entry.snapshot = snapshotOf(aggregate, mapping);
  }

  #update(entry: Tracked, snapshot: Snapshot): void {
    const { aggregate, mapping } = entry;
    for (const child of [...(mapping.children ?? [])].reverse()) {
      const before = snapshot.children.get(child) ?? new Map<number, Row>();
      const kept = new Set(child.rows(aggregate).map(({ entity }) => entity.id));
      for (const [id, row] of before) {
        if (!kept.has(id)) {
          this.#db.delete(child.table).where(eq(child.table.id, id)).run();
          this.#audit(child.entityType, id, "Deleted", row);
        }
      }
    }

    const current = mapping.row(aggregate);
    const changes = differences(snapshot.root, current);
    const rootChanged = Object.keys(changes).length > 0;
    if (rootChanged || this.#childrenChanged(entry, snapshot)) {
      const values: Row = { version: aggregate.version + 1 };
      for (const key of Object.keys(changes)) {
        values[key] = current[key];
      }
      const result = this.#db
        .update(mapping.table)
        .set(values as never)
        .where(and(eq(mapping.table.id, aggregate.id), eq(mapping.table.version, aggregate.version)))
        .run();
      if (result.changes === 0) {
        throw new ConflictError(`${mapping.entityType} ${aggregate.id} was changed by someone else; reload it and try again.`);
      }
      aggregate.setVersion(aggregate.version + 1);
      if (rootChanged) {
        this.#audit(mapping.entityType, aggregate.id, "Updated", changes);
      }
    }

    for (const child of mapping.children ?? []) {
      const before = snapshot.children.get(child) ?? new Map<number, Row>();
      for (const { entity, row } of child.rows(aggregate)) {
        if (entity.isNew) {
          this.#insertChild(child, entity, row);
          continue;
        }
        const original = before.get(entity.id);
        const childChanges = original ? differences(original, row) : {};
        if (Object.keys(childChanges).length > 0) {
          this.#db
            .update(child.table)
            .set(pick(row, Object.keys(childChanges)) as never)
            .where(eq(child.table.id, entity.id))
            .run();
          this.#audit(child.entityType, entity.id, "Updated", childChanges);
        }
      }
    }
    entry.snapshot = snapshotOf(aggregate, mapping);
  }

  #delete(entry: Tracked): void {
    const { aggregate, mapping, snapshot } = entry;
    if (!snapshot) {
      return;
    }
    for (const child of [...(mapping.children ?? [])].reverse()) {
      for (const [id, row] of snapshot.children.get(child) ?? []) {
        this.#db.delete(child.table).where(eq(child.table.id, id)).run();
        this.#audit(child.entityType, id, "Deleted", row);
      }
    }
    const result = this.#db
      .delete(mapping.table)
      .where(and(eq(mapping.table.id, aggregate.id), eq(mapping.table.version, aggregate.version)))
      .run();
    if (result.changes === 0) {
      throw new ConflictError(`${mapping.entityType} ${aggregate.id} was changed by someone else; reload it and try again.`);
    }
    this.#audit(mapping.entityType, aggregate.id, "Deleted", snapshot.root);
  }

  #insertChild(child: ChildMapping<AggregateRoot>, entity: Entity, row: Row): void {
    const result = this.#db
      .insert(child.table)
      .values(row as never)
      .run();
    entity.assignId(Number(result.lastInsertRowid));
    this.#audit(child.entityType, entity.id, "Created", row);
  }

  #audit(entityType: string, id: number, action: AuditAction, changes: Row): void {
    this.#db
      .insert(auditEntries)
      .values({
        entityType,
        entityId: String(id),
        action,
        summary: summarize(entityType, action, changes),
        changes: JSON.stringify(changes),
        actor: this.#actor,
        occurredAt: this.#now.toISOString(),
      })
      .run();
  }
}

function snapshotOf(aggregate: AggregateRoot, mapping: AggregateMapping<AggregateRoot>): Snapshot {
  const children = new Map<ChildMapping<AggregateRoot>, Map<number, Row>>();
  for (const child of mapping.children ?? []) {
    children.set(child, new Map(child.rows(aggregate).map(({ entity, row }) => [entity.id, { ...row }])));
  }
  return { root: { ...mapping.row(aggregate) }, children };
}

export function differences(before: Row, after: Row): Row {
  const changes: Row = {};
  for (const key of Object.keys(after)) {
    if (!sameValue(before[key], after[key])) {
      changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
    }
  }
  return changes;
}

/** JSON columns hold arrays and objects that are rebuilt on every read, so they are compared by content. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return Object.is(a, b);
}

function pick(row: Row, keys: string[]): Row {
  const picked: Row = {};
  for (const key of keys) {
    picked[key] = row[key];
  }
  return picked;
}

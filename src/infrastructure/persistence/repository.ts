import { and, count, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { AggregateRoot } from "../../domain/common/entity.js";
import type { AggregateMapping, ChangeTracker } from "./change-tracker.js";
import type { Db } from "./database.js";
import type { RepositoryContext } from "./unit-of-work.js";

export abstract class Repository<A extends AggregateRoot> {
  protected readonly db: Db;
  protected readonly tracker: ChangeTracker;
  protected readonly now: Date;
  protected abstract readonly mapping: AggregateMapping<A>;

  constructor(context: RepositoryContext) {
    this.db = context.db;
    this.tracker = context.tracker;
    this.now = context.now;
  }

  add(aggregate: A): A {
    return this.tracker.add(aggregate, this.mapping);
  }

  remove(aggregate: A): void {
    this.tracker.remove(aggregate);
  }

  protected loaded(id: number, restore: () => A): A {
    return this.tracker.identity(this.mapping, id, restore);
  }
}

const escapeCharacter = "\\";

export function escapeLike(term: string): string {
  return term
    .replaceAll(escapeCharacter, escapeCharacter + escapeCharacter)
    .replaceAll("%", `${escapeCharacter}%`)
    .replaceAll("_", `${escapeCharacter}_`);
}

export function containsPattern(term: string): string {
  return `%${escapeLike(term.trim())}%`;
}

/** Case-insensitive "contains" match, with the user's % and _ taken literally. */
export function contains(column: SQLiteColumn | SQL, term: string): SQL {
  return sql`${column} LIKE ${containsPattern(term)} ESCAPE '\\'`;
}

/** Case-insensitive equality, with the user's % and _ taken literally. */
export function equalsIgnoringCase(column: SQLiteColumn | SQL, term: string): SQL {
  return sql`${column} LIKE ${escapeLike(term.trim())} ESCAPE '\\'`;
}

/** Joins the filters that were given; undefined when there are none. */
export function allOf(conditions: readonly (SQL | undefined)[]): SQL | undefined {
  const present = conditions.filter((c): c is SQL => c !== undefined);
  return present.length > 0 ? and(...present) : undefined;
}

export function countRows(db: Db, table: SQLiteTable, where: SQL | undefined): number {
  return db.select({ value: count() }).from(table).where(where).get()?.value ?? 0;
}

export function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) {
      group.push(row);
    } else {
      groups.set(k, [row]);
    }
  }
  return groups;
}

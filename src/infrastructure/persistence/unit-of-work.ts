import { ConflictError } from "../../application/common/errors.js";
import { SystemActor, type Clock, type EventPublisher, type Transaction, type UnitOfWork } from "../../application/common/ports.js";
import type { DomainEvent } from "../../domain/common/entity.js";
import { ChangeTracker } from "./change-tracker.js";
import type { AppDatabase, Db } from "./database.js";

export interface RepositoryContext {
  readonly db: Db;
  readonly tracker: ChangeTracker;
  readonly now: Date;
}

/**
 * SQLite allows one writer at a time. A write runs as an IMMEDIATE transaction, so it takes the lock before its first
 * read and two requests can never act on the same stale state. better-sqlite3 runs the work synchronously, so the
 * work cannot await anything while it holds the lock.
 */
export class SqliteUnitOfWork<R extends object> implements UnitOfWork<R> {
  readonly #database: AppDatabase;
  readonly #clock: Clock;
  readonly #publisher: EventPublisher;
  readonly #createRepositories: (context: RepositoryContext) => R;

  constructor(database: AppDatabase, clock: Clock, publisher: EventPublisher, createRepositories: (context: RepositoryContext) => R) {
    this.#database = database;
    this.#clock = clock;
    this.#publisher = publisher;
    this.#createRepositories = createRepositories;
  }

  async write<T>(actor: string, work: (tx: Transaction<R>) => T): Promise<T> {
    let events: DomainEvent[] = [];
    const run = this.#database.sqlite.transaction(() => {
      const now = this.#clock.now();
      const tracker = new ChangeTracker(this.#database.db, actor, now);
      const result = work(this.#transaction(tracker, now, actor));
      tracker.flush();
      events = tracker.takeEvents();
      return result;
    });
    let result: T;
    try {
      result = run.immediate();
    } catch (error) {
      throw translate(error);
    }
    await this.#publisher.publish(events);
    return result;
  }

  read<T>(work: (tx: Transaction<R>) => T): T {
    const run = this.#database.sqlite.transaction(() => {
      const now = this.#clock.now();
      return work(this.#transaction(new ChangeTracker(this.#database.db, SystemActor, now, true), now, SystemActor));
    });
    return run.deferred();
  }

  #transaction(tracker: ChangeTracker, now: Date, actor: string): Transaction<R> {
    const repositories = this.#createRepositories({ db: this.#database.db, tracker, now });
    return Object.assign(repositories, { save: () => tracker.flush(), now, actor });
  }
}

function translate(error: unknown): unknown {
  if (error instanceof Error && "code" in error && error.code === "SQLITE_CONSTRAINT_UNIQUE") {
    return new ConflictError("A record with the same key already exists.");
  }
  return error;
}

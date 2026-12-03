import type { DomainEvent } from "../../domain/common/entity.js";

export interface Clock {
  now(): Date;
  /** Runs <callback> once <delayMs> have passed on this clock. Returns a function that cancels it. */
  schedule(delayMs: number, callback: () => void | Promise<void>): () => void;
}

export type Transaction<R> = R & {
  /** Writes the changes so far, with their audit entries, so new records get their ids. */
  save(): void;
  readonly now: Date;
  readonly actor: string;
};

export interface UnitOfWork<R> {
  /** Runs <work> in one write transaction that holds the database lock until it commits, then publishes the events raised. */
  write<T>(actor: string, work: (tx: Transaction<R>) => T): Promise<T>;
  read<T>(work: (tx: Transaction<R>) => T): T;
}

export type EventHandler<E extends DomainEvent = DomainEvent> = (event: E) => void | Promise<void>;

export interface EventPublisher {
  publish(events: readonly DomainEvent[]): Promise<void>;
}

/** The actor recorded for scheduled work and the seed data. */
export const SystemActor = "system";

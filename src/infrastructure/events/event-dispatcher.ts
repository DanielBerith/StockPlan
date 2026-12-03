import type { EventHandler, EventPublisher } from "../../application/common/ports.js";
import type { DomainEvent } from "../../domain/common/entity.js";

export type ErrorLogger = (message: string, error: unknown) => void;

/** Hands each event, after its transaction has committed, to the handlers registered for its type. */
export class EventDispatcher implements EventPublisher {
  readonly #handlers = new Map<string, EventHandler[]>();
  readonly #logError: ErrorLogger;

  constructor(logError: ErrorLogger = () => {}) {
    this.#logError = logError;
  }

  register<E extends DomainEvent>(type: E["type"], handler: EventHandler<E>): void {
    const handlers = this.#handlers.get(type) ?? [];
    handlers.push(handler as EventHandler);
    this.#handlers.set(type, handlers);
  }

  async publish(events: readonly DomainEvent[]): Promise<void> {
    for (const event of events) {
      for (const handler of this.#handlers.get(event.type) ?? []) {
        try {
          await handler(event);
        } catch (error) {
          // The change is already committed; a failing subscriber must not undo it or fail the request.
          this.#logError(`Handler for ${event.type} failed.`, error);
        }
      }
    }
  }
}

export interface DomainEvent {
  readonly type: string;
  readonly occurredAt: Date;
}

export abstract class Entity {
  #id: number;

  protected constructor(id: number) {
    this.#id = id;
  }

  get id(): number {
    return this.#id;
  }

  get isNew(): boolean {
    return this.#id === 0;
  }

  assignId(id: number): void {
    if (this.#id !== 0) {
      throw new Error(`${this.constructor.name} already has id ${this.#id}.`);
    }
    this.#id = id;
  }
}

export abstract class AggregateRoot extends Entity {
  #version: number;
  readonly #pending: Array<() => DomainEvent> = [];

  protected constructor(id: number, version: number) {
    super(id);
    this.#version = version;
  }

  get version(): number {
    return this.#version;
  }

  setVersion(version: number): void {
    this.#version = version;
  }

  /** Builds and removes the raised events. They are built after saving, so a new aggregate reports its id. */
  dequeueEvents(): DomainEvent[] {
    const events = this.#pending.map((create) => create());
    this.#pending.length = 0;
    return events;
  }

  protected raise(create: () => DomainEvent): void {
    this.#pending.push(create);
  }
}

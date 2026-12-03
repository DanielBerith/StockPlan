import { InvalidStatusTransitionError } from "./errors.js";

export class StatusTransitions<S extends string> {
  readonly entityName: string;
  readonly #order: readonly S[];
  readonly #allowed = new Map<S, Set<S>>();

  constructor(entityName: string, statuses: readonly S[]) {
    this.entityName = entityName;
    this.#order = statuses;
  }

  allow(from: S, ...to: S[]): this {
    let targets = this.#allowed.get(from);
    if (!targets) {
      targets = new Set<S>();
      this.#allowed.set(from, targets);
    }
    for (const status of to) {
      targets.add(status);
    }
    return this;
  }

  canTransition(from: S, to: S): boolean {
    return this.#allowed.get(from)?.has(to) ?? false;
  }

  allowedFrom(from: S): S[] {
    const targets = this.#allowed.get(from);
    return targets ? this.#order.filter((status) => targets.has(status)) : [];
  }

  ensureCanTransition(from: S, to: S): void {
    if (!this.canTransition(from, to)) {
      throw new InvalidStatusTransitionError(this.entityName, from, to);
    }
  }
}

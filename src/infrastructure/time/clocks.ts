import type { Clock } from "../../application/common/ports.js";

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }

  schedule(delayMs: number, callback: () => void | Promise<void>): () => void {
    const timer = setTimeout(
      () => {
        void Promise.resolve()
          .then(callback)
          .catch(() => {});
      },
      Math.max(0, delayMs),
    );
    timer.unref();
    return () => clearTimeout(timer);
  }
}

interface Timer {
  id: number;
  due: number;
  callback: () => void | Promise<void>;
}

/** A clock that moves only when told to. Used by the tests and to replay the seed data through time. */
export class ManualClock implements Clock {
  #now: number;
  #timers: Timer[] = [];
  #nextId = 1;

  constructor(start: Date) {
    this.#now = start.getTime();
  }

  now(): Date {
    return new Date(this.#now);
  }

  get pendingTimers(): number {
    return this.#timers.length;
  }

  /** Moves the clock without running timers. It never moves back. */
  set(moment: Date): void {
    this.#now = Math.max(this.#now, moment.getTime());
  }

  schedule(delayMs: number, callback: () => void | Promise<void>): () => void {
    const timer: Timer = { id: this.#nextId++, due: this.#now + Math.max(0, delayMs), callback };
    this.#timers.push(timer);
    return () => {
      this.#timers = this.#timers.filter((t) => t.id !== timer.id);
    };
  }

  /** Moves forward by <ms>, running each timer as its time comes and waiting for it to finish. */
  async advance(ms: number): Promise<void> {
    await this.advanceTo(new Date(this.#now + ms));
  }

  async advanceTo(moment: Date): Promise<void> {
    const target = moment.getTime();
    for (;;) {
      const next = this.#timers.filter((t) => t.due <= target).sort((a, b) => a.due - b.due || a.id - b.id)[0];
      if (!next) {
        break;
      }
      this.#timers = this.#timers.filter((t) => t.id !== next.id);
      this.#now = Math.max(this.#now, next.due);
      await next.callback();
    }
    this.#now = Math.max(this.#now, target);
  }
}

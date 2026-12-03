import type { Clock } from "../../application/common/ports.js";
import { atTime, dateOf } from "../../domain/common/dates.js";

export interface JobLogger {
  info(message: string): void;
  error(message: string, error: unknown): void;
}

export interface DailyJobOptions {
  name: string;
  clock: Clock;
  /** When to run each day, in minutes after midnight UTC. */
  minuteOfDay: number;
  /** Does the day's work and describes the result for the log. */
  work: () => Promise<string>;
  logger: JobLogger;
}

/** Runs once when started, to catch up on days the server was off, and then every day at the same time. */
export class DailyJob {
  readonly #options: DailyJobOptions;
  #cancel: (() => void) | null = null;

  constructor(options: DailyJobOptions) {
    this.#options = options;
  }

  start(): void {
    this.#cancel ??= this.#options.clock.schedule(0, () => this.#run());
  }

  stop(): void {
    this.#cancel?.();
    this.#cancel = null;
  }

  async #run(): Promise<void> {
    const { name, clock, work, logger } = this.#options;
    try {
      logger.info(`${name}: ${await work()}`);
    } catch (error) {
      logger.error(`${name} failed; it will try again at its next run.`, error);
    }
    if (this.#cancel) {
      this.#cancel = clock.schedule(this.#msToNextRun(clock.now()), () => this.#run());
    }
  }

  #msToNextRun(now: Date): number {
    const today = atTime(dateOf(now), 0, this.#options.minuteOfDay).getTime();
    return today > now.getTime() ? today - now.getTime() : today + 86_400_000 - now.getTime();
  }
}

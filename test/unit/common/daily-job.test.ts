import { beforeEach, describe, expect, it } from "vitest";
import { DailyJob } from "../../../src/infrastructure/jobs/daily-job.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";

describe("a daily job", () => {
  let clock: ManualClock;
  let runs: string[];
  let log: string[];

  beforeEach(() => {
    clock = new ManualClock(new Date("2026-03-16T09:00:00Z"));
    runs = [];
    log = [];
  });

  function start(work = async () => "done"): DailyJob {
    const job = new DailyJob({
      name: "Daily check",
      clock,
      minuteOfDay: 150,
      work: () => {
        runs.push(clock.now().toISOString().slice(0, 16));
        return work();
      },
      logger: { info: (message) => log.push(message), error: (message, error) => log.push(`${message} ${String(error)}`) },
    });
    job.start();
    return job;
  }

  it("runs at the start and then every day at its time", async () => {
    start().start();
    await clock.advanceTo(new Date("2026-03-18T02:30:00Z"));
    expect(runs).toEqual(["2026-03-16T09:00", "2026-03-17T02:30", "2026-03-18T02:30"]);
    expect(log[0]).toBe("Daily check: done");
  });

  it("keeps running after a failure", async () => {
    start(async () => {
      throw new Error("Database is locked");
    });
    await clock.advanceTo(new Date("2026-03-17T03:00:00Z"));
    expect(runs).toHaveLength(2);
    expect(log[0]).toBe("Daily check failed; it will try again at its next run. Error: Database is locked");
  });

  it("stops, also while it is running", async () => {
    start().stop();
    await clock.advance(86_400_000);
    expect(runs).toEqual([]);
    const job = start(async () => {
      job.stop();
      return "last";
    });
    await clock.advance(3 * 86_400_000);
    expect([runs.length, clock.pendingTimers]).toEqual([1, 0]);
  });
});

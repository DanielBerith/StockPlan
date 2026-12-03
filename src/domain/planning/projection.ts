import { addDays, type DateOnly } from "../common/dates.js";
import { round, sumBy } from "../common/numbers.js";

export interface Arrival {
  expectedOn: DateOnly;
  quantity: number;
}

export interface ProjectedDay {
  date: DateOnly;
  arriving: number;
  onHand: number;
}

export interface Projection {
  days: ProjectedDay[];
  runsOutOn: DateOnly | null;
}

/** Stock at the end of the coming days at the average usage. Overdue orders are taken to arrive tomorrow. */
export function projectStock(
  onHand: number,
  averageUsage: number,
  arrivals: readonly Arrival[],
  today: DateOnly,
  length: number,
): Projection {
  const tomorrow = addDays(today, 1);
  let left = onHand;
  const days = Array.from({ length }, (_, i): ProjectedDay => {
    const date = addDays(tomorrow, i);
    const due = arrivals.filter((a) => a.expectedOn === date || (i === 0 && a.expectedOn < date));
    const arriving = sumBy(due, (a) => a.quantity);
    left = Math.max(0, left + arriving - averageUsage);
    return { date, arriving, onHand: round(left, 1) };
  });
  return { days, runsOutOn: days.find((day) => day.onHand === 0)?.date ?? null };
}

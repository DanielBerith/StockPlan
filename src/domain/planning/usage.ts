import { addDays, daysBetween, type DateOnly } from "../common/dates.js";
import { round } from "../common/numbers.js";

export interface Issued {
  date: DateOnly;
  quantity: number;
}

export interface Usage {
  /** Full days the figures are based on. */
  days: number;
  total: number;
  average: number;
  /** Standard deviation of the quantity used per day. */
  deviation: number;
}

/** What was used per day over the last <windowDays> full days, or since the item was added if that is more recent. */
export function usageOf(issues: readonly Issued[], addedOn: DateOnly, windowDays: number, today: DateOnly): Usage {
  const days = Math.min(windowDays, Math.max(0, daysBetween(addedOn, today)));
  if (days === 0) {
    return { days, total: 0, average: 0, deviation: 0 };
  }
  const from = addDays(today, -days);
  const perDay = new Map<DateOnly, number>();
  for (const { date, quantity } of issues) {
    if (date >= from && date < today) {
      perDay.set(date, (perDay.get(date) ?? 0) + quantity);
    }
  }
  const used = [...perDay.values()];
  const total = used.reduce((sum, quantity) => sum + quantity, 0);
  const average = total / days;
  const squares = used.reduce((sum, quantity) => sum + (quantity - average) ** 2, (days - used.length) * average ** 2);
  return { days, total, average: round(average, 3), deviation: round(Math.sqrt(squares / days), 3) };
}

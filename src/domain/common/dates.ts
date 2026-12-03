/** A calendar date without a time, written yyyy-mm-dd. Compares correctly as a string. */
export type DateOnly = string;

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayMs = 86_400_000;

export function isDateOnly(value: string): boolean {
  const match = datePattern.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parts(date: DateOnly): [number, number, number] {
  const match = datePattern.exec(date);
  if (!match) {
    throw new RangeError(`${date} is not a date in the form yyyy-mm-dd.`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function format(date: Date): DateOnly {
  return date.toISOString().slice(0, 10);
}

export function dateOf(moment: Date): DateOnly {
  return format(moment);
}

export function startOfDay(date: DateOnly): Date {
  const [year, month, day] = parts(date);
  return new Date(Date.UTC(year, month - 1, day));
}

export function atTime(date: DateOnly, hours: number, minutes = 0): Date {
  return new Date(startOfDay(date).getTime() + hours * 3_600_000 + minutes * 60_000);
}

export function addDays(date: DateOnly, days: number): DateOnly {
  return format(new Date(startOfDay(date).getTime() + days * dayMs));
}

/** Adds months, keeping the day where it can and otherwise using the last day of the month. */
export function addMonths(date: DateOnly, months: number): DateOnly {
  const [year, month, day] = parts(date);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return format(target);
}

export function addYears(date: DateOnly, years: number): DateOnly {
  return addMonths(date, years * 12);
}

export function daysBetween(from: DateOnly, to: DateOnly): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / dayMs);
}

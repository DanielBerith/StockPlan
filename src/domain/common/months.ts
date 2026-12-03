import { addMonths, type DateOnly } from "./dates.js";

/** A calendar month written yyyy-MM. Compares correctly as a string. */
export type Month = string;

export function monthOf(date: DateOnly): Month {
  return date.slice(0, 7);
}

export function firstDay(month: Month): DateOnly {
  return `${month}-01`;
}

export function shiftMonth(month: Month, months: number): Month {
  return monthOf(addMonths(firstDay(month), months));
}

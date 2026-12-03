import { z } from "zod";
import { addDays, addYears, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { checkDateRange, query } from "./validation.js";

export const periodQuery = z
  .object({ from: query.date(), to: query.date() })
  .superRefine((value, ctx) => checkDateRange(value.from, value.to, ctx, "to", "from"));

export interface Period {
  from: DateOnly;
  to: DateOnly;
}

/** The requested period, by default the year up to its end or today. */
export function periodOf(request: z.output<typeof periodQuery>, now: Date): Period {
  const to = request.to ?? dateOf(now);
  return { from: request.from ?? addDays(addYears(to, -1), 1), to };
}

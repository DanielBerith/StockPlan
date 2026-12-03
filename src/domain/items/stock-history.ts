import { shiftMonth, type Month } from "../common/months.js";
import type { MovementKind } from "./stock-movement.js";

export interface MonthTotal {
  month: Month;
  kind: MovementKind;
  quantity: number;
}

export interface StockMonth {
  month: Month;
  opening: number;
  received: number;
  issued: number;
  adjusted: number;
  closing: number;
}

/** Stock and movements per month up to <last>, worked back from what is on hand now. */
export function stockHistory(totals: readonly MonthTotal[], onHand: number, last: Month, length: number): StockMonth[] {
  const months: StockMonth[] = [];
  let closing = onHand;
  for (let i = 0; i < length; i++) {
    const month = shiftMonth(last, -i);
    const total = (kind: MovementKind) => totals.find((t) => t.month === month && t.kind === kind)?.quantity ?? 0;
    const [received, issued, adjusted] = [total("Receipt"), total("Issue"), total("Adjustment")];
    const opening = closing - received - issued - adjusted;
    months.unshift({ month, opening, received, issued: -issued || 0, adjusted, closing });
    closing = opening;
  }
  return months;
}

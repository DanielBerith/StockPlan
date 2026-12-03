import type { Usage } from "./usage.js";

export interface PlanningRules {
  leadTimeDays: number;
  minimumOrder: number;
  orderMultiple: number;
  /** Days of use to order on top of the reorder point. */
  coverDays: number;
  /** Percentage of lead times that should pass without running out. */
  serviceLevel: number;
  /** Replaces the calculated safety stock. */
  fixedSafetyStock: number | null;
}

export interface StockPosition {
  onHand: number;
  /** Ordered but not received yet. */
  incoming: number;
}

export interface Replenishment extends StockPosition {
  averageUsage: number;
  safetyStock: number;
  reorderPoint: number;
  /** Days until the stock on hand runs out at the average usage. */
  daysOfStock: number | null;
  isLow: boolean;
  isOut: boolean;
  /** What to order now, or 0. */
  suggested: number;
}

/** An item is low once the stock on hand and on order is down to what it uses in one lead time plus its safety stock. */
export function replenish(rules: PlanningRules, usage: Usage, stock: StockPosition): Replenishment {
  const { onHand, incoming } = stock;
  const safetyStock =
    rules.fixedSafetyStock ?? Math.ceil(safetyFactor(rules.serviceLevel) * usage.deviation * Math.sqrt(rules.leadTimeDays));
  const reorderPoint = Math.ceil(usage.average * rules.leadTimeDays) + safetyStock;
  const isLow = reorderPoint > 0 && onHand + incoming <= reorderPoint;
  const needed = reorderPoint + Math.ceil(usage.average * rules.coverDays) - onHand - incoming;
  return {
    onHand,
    incoming,
    averageUsage: usage.average,
    safetyStock,
    reorderPoint,
    daysOfStock: usage.average > 0 ? Math.floor(onHand / usage.average) : null,
    isLow,
    isOut: onHand === 0,
    suggested: isLow ? orderQuantity(rules, Math.max(1, needed)) : 0,
  };
}

/** Rounds up to the minimum order and then to the order multiple. */
export function orderQuantity(rules: Pick<PlanningRules, "minimumOrder" | "orderMultiple">, needed: number): number {
  return Math.ceil(Math.max(needed, rules.minimumOrder) / rules.orderMultiple) * rules.orderMultiple;
}

/** How many standard deviations cover a service level above 50%: the inverse normal distribution, to about three decimals. */
export function safetyFactor(serviceLevel: number): number {
  const t = Math.sqrt(-2 * Math.log(1 - serviceLevel / 100));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t ** 2) / (1 + 1.432788 * t + 0.189269 * t ** 2 + 0.001308 * t ** 3);
}

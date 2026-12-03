import { daysBetween, type DateOnly } from "../common/dates.js";
import { round, sumBy } from "../common/numbers.js";

export interface Delivery {
  orderedOn: DateOnly;
  promisedOn: DateOnly;
  completedOn: DateOnly;
}

export interface DeliveryPerformance {
  orders: number;
  /** Percentage complete on or before the promised date. */
  onTime: number | null;
  averageLeadTime: number | null;
  longestLeadTime: number | null;
}

/** How a supplier kept to its lead time on completed orders. */
export function deliveryPerformance(deliveries: readonly Delivery[]): DeliveryPerformance {
  const orders = deliveries.length;
  if (orders === 0) {
    return { orders, onTime: null, averageLeadTime: null, longestLeadTime: null };
  }
  const leadTimes = deliveries.map((d) => daysBetween(d.orderedOn, d.completedOn));
  const onTime = deliveries.filter((d) => d.completedOn <= d.promisedOn).length;
  return {
    orders,
    onTime: round((100 * onTime) / orders, 1),
    averageLeadTime: round(sumBy(leadTimes, (days) => days) / orders, 1),
    longestLeadTime: Math.max(...leadTimes),
  };
}

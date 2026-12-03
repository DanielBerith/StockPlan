/**
 * Rounds half away from zero, like decimal rounding in accounting. Products such as 1.005 * 100 carry binary noise
 * (100.49999999999999), so the scaled value is first cut to 15 significant digits.
 */
export function round(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Cannot round ${value}.`);
  }
  const factor = 10 ** decimals;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = Math.round(scaled) / factor;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

export function hasAtMostDecimals(value: number, decimals: number): boolean {
  return Number.isFinite(value) && round(value, decimals) === value;
}

export function sumBy<T>(items: Iterable<T>, select: (item: T) => number, decimals = 2): number {
  let total = 0;
  for (const item of items) {
    total += select(item);
  }
  return round(total, decimals);
}

export type DailyCost = { date: string; amount: number };
export type ServiceCost = { service: string; amount: number };

export function sumCosts(values: number[]): number {
  return values.reduce((sum, value) => {
    if (!Number.isFinite(value)) throw new Error('Cost values must be finite numbers');
    return sum + value;
  }, 0);
}
export function percentageChange(current: number, previous: number): number | null {
  if (![current, previous].every(Number.isFinite)) throw new Error('Periods must be finite numbers');
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
export function forecastMonthToDate(daily: DailyCost[], daysInMonth: number): number | null {
  if (!Number.isInteger(daysInMonth) || daysInMonth < 1 || daysInMonth > 31) throw new Error('Invalid days in month');
  if (!daily.length) return null;
  const observed = sumCosts(daily.map(x => x.amount));
  const elapsed = daily.length;
  if (elapsed > daysInMonth) throw new Error('Observed days exceed days in month');
  return observed / elapsed * daysInMonth;
}
export function aggregateServices(records: ServiceCost[]): ServiceCost[] {
  const totals = new Map<string, number>();
  for (const item of records) totals.set(item.service, (totals.get(item.service) ?? 0) + item.amount);
  return [...totals.entries()].map(([service, amount]) => ({service, amount})).sort((a,b) => b.amount-a.amount);
}
export function detectSimpleAnomaly(current: number, baseline: number, minimumAbsoluteIncrease = 25, thresholdPercent = 30) {
  const change = percentageChange(current, baseline);
  const increase = current - baseline;
  return { isAnomaly: change !== null && increase >= minimumAbsoluteIncrease && change >= thresholdPercent,
    changePercent: change, increase, evidence: {current, baseline, minimumAbsoluteIncrease, thresholdPercent} };
}

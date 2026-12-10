export type DailyServiceSpend = { date: string; service: string; amount: number; currency: string };
export type ServiceAnomaly = {
  date: string;
  service: string;
  amount: number;
  baseline: number;
  increase: number;
  increasePercent: number | null;
  confidence: 'MEDIUM' | 'HIGH';
  evidenceDays: number;
};

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Detects spikes against the preceding 28 observed calendar days for the same service.
 * Missing dates are not treated as zero: incomplete syncs must not create false alerts.
 */
export function detectServiceAnomalies(records: DailyServiceSpend[], minimumHistoryDays = 14): ServiceAnomaly[] {
  if (!Number.isInteger(minimumHistoryDays) || minimumHistoryDays < 7) throw new Error('At least seven history days are required');
  const valid = records.filter((row) => Number.isFinite(row.amount) && row.amount >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(row.date));
  const currencies = new Set(valid.map((row) => row.currency));
  if (currencies.size > 1) return [];
  const grouped = new Map<string, Map<string, number>>();
  for (const row of valid) {
    const days = grouped.get(row.service) ?? new Map<string, number>();
    days.set(row.date, (days.get(row.date) ?? 0) + row.amount);
    grouped.set(row.service, days);
  }
  const anomalies: ServiceAnomaly[] = [];
  for (const [service, days] of grouped) {
    const dates = [...days.keys()].sort();
    for (let index = 0; index < dates.length; index++) {
      const date = dates[index];
      const currentTime = Date.parse(`${date}T00:00:00.000Z`);
      const history = dates.slice(0, index).filter((day) => {
        const ageDays = (currentTime - Date.parse(`${day}T00:00:00.000Z`)) / 86400000;
        return ageDays > 0 && ageDays <= 28;
      });
      if (history.length < minimumHistoryDays) continue;
      const values = history.map((day) => days.get(day) ?? 0);
      const baseline = median(values);
      const current = days.get(date) ?? 0;
      const increase = current - baseline;
      const increasePercent = baseline === 0 ? (current > 0 ? null : 0) : increase / baseline * 100;
      const deviations = values.map((value) => Math.abs(value - baseline));
      const mad = median(deviations);
      const robustThreshold = baseline + Math.max(25, 3 * 1.4826 * mad);
      if (current > robustThreshold && increase >= 25) {
        anomalies.push({ date, service, amount: current, baseline, increase, increasePercent, confidence: history.length >= 21 ? 'HIGH' : 'MEDIUM', evidenceDays: history.length });
      }
    }
  }
  return anomalies.sort((a, b) => b.increase - a.increase).slice(0, 50);
}

export function forecastMonthEnd(observedDailyTotals: number[], elapsedDays: number, daysInMonth: number) {
  if (!Number.isInteger(elapsedDays) || !Number.isInteger(daysInMonth) || elapsedDays < 1 || daysInMonth < elapsedDays || daysInMonth > 31) {
    throw new Error('Invalid forecast period');
  }
  if (observedDailyTotals.length < 3 || observedDailyTotals.some((value) => !Number.isFinite(value) || value < 0)) return null;
  const observedTotal = observedDailyTotals.reduce((sum, value) => sum + value, 0);
  const average = observedTotal / observedDailyTotals.length;
  const remainingDays = daysInMonth - elapsedDays;
  const projected = observedTotal + average * remainingDays;
  const variance = observedDailyTotals.reduce((sum, value) => sum + (value - average) ** 2, 0) / observedDailyTotals.length;
  const dailyStdDev = Math.sqrt(variance);
  const uncertainty = 1.96 * dailyStdDev * Math.sqrt(remainingDays);
  return {
    projected: Number(projected.toFixed(2)),
    lower: Number(Math.max(observedTotal, projected - uncertainty).toFixed(2)),
    upper: Number((projected + uncertainty).toFixed(2)),
    averageDaily: Number(average.toFixed(2)),
    observedDays: observedDailyTotals.length,
    elapsedDays,
    daysInMonth,
    method: 'month-to-date daily average with a volatility interval',
  };
}

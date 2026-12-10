const MINIMUM_DATAPOINTS = 168;

export function summarizeHourlyMetric(values: Array<number | null | undefined>, divisor = 1) {
  const valid = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  if (!valid.length || !Number.isFinite(divisor) || divisor <= 0) {
    return { average: null as number | null, peak: null as number | null, datapoints: 0 };
  }
  const average = valid.reduce((sum, value) => sum + value, 0) / valid.length / divisor;
  const peak = Math.max(...valid) / divisor;
  return {
    average: Number(average.toFixed(2)),
    peak: Number(peak.toFixed(2)),
    datapoints: valid.length,
  };
}

export function classifyCpuEvidence(input: {
  datapoints: number;
  averageCpuPercent: number | null;
  peakCpuPercent: number | null;
}) {
  const enoughData = input.datapoints >= MINIMUM_DATAPOINTS
    && input.averageCpuPercent !== null
    && input.peakCpuPercent !== null;
  const lowCpu = enoughData && input.averageCpuPercent! <= 10 && input.peakCpuPercent! <= 40;
  return {
    classification: lowCpu ? 'investigate_low_cpu' as const : 'no_conclusion' as const,
    reason: !enoughData
      ? `Insufficient CPU history: ${input.datapoints} hourly datapoints; at least ${MINIMUM_DATAPOINTS} are required.`
      : lowCpu
        ? 'Average CPU was at or below 10% and observed peak CPU was at or below 40% over the sampled period. Review workload patterns and other metrics before any change.'
        : 'CPU evidence does not meet the low-utilization investigation threshold.',
  };
}


export function summarizeAgentSeries(series: Array<{ average: number | null; peak: number | null; mount: string }>) {
  const averages = series.map((item) => item.average).filter((value): value is number => value !== null && Number.isFinite(value));
  const peaks = series.map((item) => item.peak).filter((value): value is number => value !== null && Number.isFinite(value));
  return {
    average: averages.length ? Number(Math.max(...averages).toFixed(2)) : null,
    peak: peaks.length ? Number(Math.max(...peaks).toFixed(2)) : null,
    mounts: series.filter((item) => item.average !== null || item.peak !== null).map((item) => item.mount),
  };
}

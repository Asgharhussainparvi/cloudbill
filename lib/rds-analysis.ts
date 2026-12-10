const MINIMUM_DATAPOINTS = 168;
const GIB = 1024 * 1024 * 1024;

export function summarizeRdsMetric(values: Array<number | null | undefined>, divisor = 1) {
  const valid = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  if (!valid.length || !Number.isFinite(divisor) || divisor <= 0) {
    return { average: null as number | null, peak: null as number | null, minimum: null as number | null, datapoints: 0 };
  }
  const average = valid.reduce((sum, value) => sum + value, 0) / valid.length / divisor;
  return {
    average: Number(average.toFixed(3)),
    peak: Number((Math.max(...valid) / divisor).toFixed(3)),
    minimum: Number((Math.min(...valid) / divisor).toFixed(3)),
    datapoints: valid.length,
  };
}

export function classifyRdsActivity(input: {
  cpuDatapoints: number;
  averageCpuPercent: number | null;
  peakCpuPercent: number | null;
  connectionDatapoints: number;
  averageConnections: number | null;
  peakConnections: number | null;
}) {
  const enoughData = input.cpuDatapoints >= MINIMUM_DATAPOINTS
    && input.connectionDatapoints >= MINIMUM_DATAPOINTS
    && input.averageCpuPercent !== null
    && input.peakCpuPercent !== null
    && input.averageConnections !== null
    && input.peakConnections !== null;
  const lowActivity = enoughData
    && input.averageCpuPercent! <= 10
    && input.peakCpuPercent! <= 40
    && input.averageConnections! <= 5
    && input.peakConnections! <= 20;
  return {
    classification: lowActivity ? 'review_low_activity' as const : 'no_conclusion' as const,
    reason: !enoughData
      ? `Insufficient CPU or connection history: ${Math.min(input.cpuDatapoints, input.connectionDatapoints)} paired hourly datapoints; at least ${MINIMUM_DATAPOINTS} are required.`
      : lowActivity
        ? 'CPU and connection activity were low over the sampled period. Review application schedules, workload requirements, failover design, and performance before considering a change.'
        : 'Observed CPU or connection activity does not meet the low-activity review threshold.',
  };
}

export const RDS_GIB = GIB;

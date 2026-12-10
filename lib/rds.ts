import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch';
import { DescribeDBInstancesCommand, RDSClient, type DBInstance } from '@aws-sdk/client-rds';
import type { AwsTemporaryCredentials } from '@/lib/aws';
import { classifyRdsActivity, summarizeRdsMetric, RDS_GIB } from '@/lib/rds-analysis';

const MAX_INSTANCES = 25;
const HISTORY_DAYS = 14;
const MS_PER_HOUR = 60 * 60 * 1000;

type MetricName = 'CPUUtilization' | 'DatabaseConnections' | 'FreeStorageSpace' | 'FreeableMemory' | 'ReadIOPS' | 'WriteIOPS' | 'ReadLatency' | 'WriteLatency';
type MetricStat = 'Average' | 'Maximum' | 'Minimum';

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      output[index] = await fn(items[index]);
    }
  }));
  return output;
}

async function readMetric(input: {
  client: CloudWatchClient; dbInstanceIdentifier: string; metricName: MetricName;
  start: Date; end: Date; statistics: MetricStat[];
}) {
  const result = await input.client.send(new GetMetricStatisticsCommand({
    Namespace: 'AWS/RDS', MetricName: input.metricName,
    Dimensions: [{ Name: 'DBInstanceIdentifier', Value: input.dbInstanceIdentifier }],
    StartTime: input.start, EndTime: input.end, Period: 3600, Statistics: input.statistics,
  }));
  return result.Datapoints ?? [];
}

function numeric(points: Array<{ Average?: number; Maximum?: number; Minimum?: number }>, key: MetricStat) {
  return points.map((point) => point[key]);
}

/** Read-only RDS inventory and 14-day CloudWatch activity evidence. */
export async function inspectRds(input: { credentials: AwsTemporaryCredentials; region: string; now?: Date }) {
  const rds = new RDSClient({ region: input.region, credentials: input.credentials, maxAttempts: 4 });
  const cloudWatch = new CloudWatchClient({ region: input.region, credentials: input.credentials, maxAttempts: 4 });
  const instances: DBInstance[] = [];
  let marker: string | undefined;
  let truncated = false;
  do {
    const page = await rds.send(new DescribeDBInstancesCommand({ Marker: marker, MaxRecords: 100 }));
    const pageInstances = page.DBInstances ?? [];
    for (let index = 0; index < pageInstances.length; index += 1) {
      const instance = pageInstances[index];
      if (instance.DBInstanceIdentifier) instances.push(instance);
      if (instances.length >= MAX_INSTANCES) {
        truncated = Boolean(page.Marker) || index < pageInstances.length - 1;
        break;
      }
    }
    if (instances.length >= MAX_INSTANCES) break;
    marker = page.Marker;
  } while (marker);

  const end = input.now ?? new Date();
  const start = new Date(end.getTime() - HISTORY_DAYS * 24 * MS_PER_HOUR);
  const evidence = await mapWithConcurrency(instances, 3, async (instance) => {
    const id = instance.DBInstanceIdentifier!;
    const [cpu, connections, freeStorage, freeableMemory, readIops, writeIops, readLatency, writeLatency] = await Promise.all([
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'CPUUtilization', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'DatabaseConnections', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'FreeStorageSpace', start, end, statistics: ['Minimum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'FreeableMemory', start, end, statistics: ['Average'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'ReadIOPS', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'WriteIOPS', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'ReadLatency', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, dbInstanceIdentifier: id, metricName: 'WriteLatency', start, end, statistics: ['Average', 'Maximum'] }),
    ]);
    const cpuAverage = summarizeRdsMetric(numeric(cpu, 'Average'));
    const cpuPeak = summarizeRdsMetric(numeric(cpu, 'Maximum'));
    const connectionAverage = summarizeRdsMetric(numeric(connections, 'Average'));
    const connectionPeak = summarizeRdsMetric(numeric(connections, 'Maximum'));
    const storage = summarizeRdsMetric(numeric(freeStorage, 'Minimum'), RDS_GIB);
    const memory = summarizeRdsMetric(numeric(freeableMemory, 'Average'), RDS_GIB);
    const read = summarizeRdsMetric(numeric(readIops, 'Average'));
    const write = summarizeRdsMetric(numeric(writeIops, 'Average'));
    const readLatencySummary = summarizeRdsMetric(numeric(readLatency, 'Average'), 0.001);
    const writeLatencySummary = summarizeRdsMetric(numeric(writeLatency, 'Average'), 0.001);
    const classification = classifyRdsActivity({
      cpuDatapoints: cpuAverage.datapoints, averageCpuPercent: cpuAverage.average, peakCpuPercent: cpuPeak.peak,
      connectionDatapoints: connectionAverage.datapoints, averageConnections: connectionAverage.average, peakConnections: connectionPeak.peak,
    });
    return {
      dbInstanceIdentifier: id,
      engine: instance.Engine ?? 'Unknown',
      engineVersion: instance.EngineVersion ?? null,
      instanceClass: instance.DBInstanceClass ?? 'Unknown',
      status: instance.DBInstanceStatus ?? 'Unknown',
      multiAz: instance.MultiAZ ?? false,
      allocatedStorageGiB: instance.AllocatedStorage ?? null,
      averageCpuPercent: cpuAverage.average,
      peakCpuPercent: cpuPeak.peak,
      averageConnections: connectionAverage.average,
      peakConnections: connectionPeak.peak,
      minimumFreeStorageGiB: storage.minimum,
      averageFreeableMemoryGiB: memory.average,
      averageReadIops: read.average,
      averageWriteIops: write.average,
      averageReadLatencyMs: readLatencySummary.average,
      averageWriteLatencyMs: writeLatencySummary.average,
      cpuDatapoints: cpuAverage.datapoints,
      connectionDatapoints: connectionAverage.datapoints,
      classification: classification.classification,
      reason: classification.reason,
    };
  });

  return {
    region: input.region, historyStart: start.toISOString(), historyEnd: end.toISOString(), historyDays: HISTORY_DAYS,
    instancesScanned: evidence.length, truncated, instances: evidence,
    limitations: [
      'RDS metrics are hourly summaries over the previous 14 days; missing datapoints are unavailable, not zero.',
      'Low CPU and connection counts are investigation signals only. They do not establish that a database is unused or safe to resize.',
      'Free storage is the minimum observed hourly value; allocated storage is configuration metadata, not a forecast of exhaustion.',
      'Latency and IOPS averages can hide short-lived peaks. Review native performance insights, query load, and application SLOs before changes.',
      'Metrics and availability differ by database engine, deployment type, and configuration. Unsupported metrics remain unavailable.',
      'This inspection is read-only and does not modify RDS resources.',
    ],
  };
}

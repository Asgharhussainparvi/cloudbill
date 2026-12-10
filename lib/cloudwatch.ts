import {
  CloudWatchClient,
  GetMetricStatisticsCommand,
  ListMetricsCommand,
} from '@aws-sdk/client-cloudwatch';
import {
  DescribeInstancesCommand,
  EC2Client,
} from '@aws-sdk/client-ec2';
import type { AwsTemporaryCredentials } from '@/lib/aws';
import { classifyCpuEvidence, summarizeAgentSeries, summarizeHourlyMetric } from '@/lib/cloudwatch-analysis';

const MAX_INSTANCES = 25;
const HISTORY_DAYS = 14;
const MIB = 1024 * 1024;

type InstanceEvidence = {
  instanceId: string;
  instanceType: string;
  name: string | null;
  launchTime: string | null;
  averageCpuPercent: number | null;
  peakCpuPercent: number | null;
  datapoints: number;
  networkInMiBPerHour: number | null;
  networkOutMiBPerHour: number | null;
  ebsReadMiBPerHour: number | null;
  ebsWriteMiBPerHour: number | null;
  statusCheckFailedHours: number | null;
  memoryUsedPercentAverage: number | null;
  memoryUsedPercentPeak: number | null;
  diskUsedPercentMaxAverage: number | null;
  diskUsedPercentMaxPeak: number | null;
  diskMounts: string[];
  classification: 'investigate_low_cpu' | 'no_conclusion';
  reason: string;
};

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
  client: CloudWatchClient;
  instanceId: string;
  metricName: string;
  start: Date;
  end: Date;
  statistics: Array<'Average' | 'Maximum' | 'Sum'>;
}) {
  const result = await input.client.send(new GetMetricStatisticsCommand({
    Namespace: 'AWS/EC2',
    MetricName: input.metricName,
    Dimensions: [{ Name: 'InstanceId', Value: input.instanceId }],
    StartTime: input.start,
    EndTime: input.end,
    Period: 3600,
    Statistics: input.statistics,
  }));
  return result.Datapoints ?? [];
}


async function readAgentMetric(input: {
  client: CloudWatchClient;
  instanceId: string;
  metricName: 'mem_used_percent' | 'disk_used_percent';
  start: Date;
  end: Date;
}) {
  const descriptors: Array<{ Dimensions?: Array<{ Name?: string; Value?: string }> }> = [];
  let nextToken: string | undefined;
  let pages = 0;
  do {
    const page = await input.client.send(new ListMetricsCommand({
      Namespace: 'CWAgent', MetricName: input.metricName,
      Dimensions: [{ Name: 'InstanceId', Value: input.instanceId }], NextToken: nextToken,
    }));
    descriptors.push(...(page.Metrics ?? []));
    nextToken = page.NextToken;
    pages += 1;
  } while (nextToken && descriptors.length < 50 && pages < 5);

  const matching = descriptors.filter((metric) =>
    metric.Dimensions?.some((dimension) => dimension.Name === 'InstanceId' && dimension.Value === input.instanceId),
  ).slice(0, input.metricName === 'disk_used_percent' ? 10 : 3);
  const series = await Promise.all(matching.map(async (metric) => {
    const result = await input.client.send(new GetMetricStatisticsCommand({
      Namespace: 'CWAgent', MetricName: input.metricName, Dimensions: metric.Dimensions,
      StartTime: input.start, EndTime: input.end, Period: 3600, Statistics: ['Average', 'Maximum'],
    }));
    const points = result.Datapoints ?? [];
    const average = summarizeHourlyMetric(points.map((point) => point.Average));
    const peak = summarizeHourlyMetric(points.map((point) => point.Maximum));
    const dimensions = metric.Dimensions ?? [];
    const mount = dimensions.find((dimension) => dimension.Name === 'path')?.Value
      ?? dimensions.find((dimension) => dimension.Name === 'device')?.Value
      ?? dimensions.find((dimension) => dimension.Name === 'fstype')?.Value;
    return { average: average.average, peak: peak.peak, mount: mount ?? 'unknown' };
  }));
  return summarizeAgentSeries(series);
}

/** Read-only EC2 inventory plus 14-day standard and optional CloudWatch Agent evidence. */
export async function inspectEc2Cpu(input: {
  credentials: AwsTemporaryCredentials;
  region: string;
  now?: Date;
}) {
  const ec2 = new EC2Client({ region: input.region, credentials: input.credentials, maxAttempts: 4 });
  const cloudWatch = new CloudWatchClient({ region: input.region, credentials: input.credentials, maxAttempts: 4 });
  const instances: Array<{ instanceId: string; instanceType: string; name: string | null; launchTime: Date | null }> = [];
  let nextToken: string | undefined;
  let truncated = false;

  do {
    const page = await ec2.send(new DescribeInstancesCommand({
      NextToken: nextToken,
      MaxResults: 100,
      Filters: [{ Name: 'instance-state-name', Values: ['running'] }],
    }));
    const pageInstances = (page.Reservations ?? []).flatMap((reservation) => reservation.Instances ?? []);
    for (const instance of pageInstances) {
      if (!instance.InstanceId || !instance.InstanceType) continue;
      const nameTag = instance.Tags?.find((tag) => tag.Key === 'Name')?.Value ?? null;
      instances.push({ instanceId: instance.InstanceId, instanceType: instance.InstanceType, name: nameTag, launchTime: instance.LaunchTime ?? null });
      if (instances.length >= MAX_INSTANCES) break;
    }
    if (instances.length >= MAX_INSTANCES) {
      truncated = Boolean(page.NextToken) || pageInstances.length > instances.length;
      break;
    }
    nextToken = page.NextToken;
  } while (nextToken);

  const end = input.now ?? new Date();
  const start = new Date(end.getTime() - HISTORY_DAYS * 24 * 60 * 60 * 1000);
  const evidence = await mapWithConcurrency(instances, 4, async (instance): Promise<InstanceEvidence> => {
    const [cpuPoints, networkInPoints, networkOutPoints, ebsReadPoints, ebsWritePoints, statusPoints, memory, disk] = await Promise.all([
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'CPUUtilization', start, end, statistics: ['Average', 'Maximum'] }),
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'NetworkIn', start, end, statistics: ['Sum'] }),
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'NetworkOut', start, end, statistics: ['Sum'] }),
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'EBSReadBytes', start, end, statistics: ['Sum'] }),
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'EBSWriteBytes', start, end, statistics: ['Sum'] }),
      readMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'StatusCheckFailed', start, end, statistics: ['Maximum'] }),
      readAgentMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'mem_used_percent', start, end }),
      readAgentMetric({ client: cloudWatch, instanceId: instance.instanceId, metricName: 'disk_used_percent', start, end }),
    ]);
    const cpuAverage = summarizeHourlyMetric(cpuPoints.map((point) => point.Average));
    const cpuPeak = summarizeHourlyMetric(cpuPoints.map((point) => point.Maximum));
    const classification = classifyCpuEvidence({ datapoints: cpuAverage.datapoints, averageCpuPercent: cpuAverage.average, peakCpuPercent: cpuPeak.peak });
    const networkIn = summarizeHourlyMetric(networkInPoints.map((point) => point.Sum), MIB);
    const networkOut = summarizeHourlyMetric(networkOutPoints.map((point) => point.Sum), MIB);
    const ebsRead = summarizeHourlyMetric(ebsReadPoints.map((point) => point.Sum), MIB);
    const ebsWrite = summarizeHourlyMetric(ebsWritePoints.map((point) => point.Sum), MIB);
    const statusFailures = statusPoints.length ? statusPoints.filter((point) => (point.Maximum ?? 0) > 0).length : null;
    return {
      instanceId: instance.instanceId,
      instanceType: instance.instanceType,
      name: instance.name,
      launchTime: instance.launchTime?.toISOString() ?? null,
      averageCpuPercent: cpuAverage.average,
      peakCpuPercent: cpuPeak.peak,
      datapoints: cpuAverage.datapoints,
      networkInMiBPerHour: networkIn.average,
      networkOutMiBPerHour: networkOut.average,
      ebsReadMiBPerHour: ebsRead.average,
      ebsWriteMiBPerHour: ebsWrite.average,
      statusCheckFailedHours: statusFailures,
      memoryUsedPercentAverage: memory.average,
      memoryUsedPercentPeak: memory.peak,
      diskUsedPercentMaxAverage: disk.average,
      diskUsedPercentMaxPeak: disk.peak,
      diskMounts: disk.mounts,
      classification: classification.classification,
      reason: classification.reason,
    };
  });

  return {
    region: input.region,
    historyStart: start.toISOString(),
    historyEnd: end.toISOString(),
    historyDays: HISTORY_DAYS,
    instancesScanned: evidence.length,
    truncated,
    instances: evidence,
    limitations: [
      'CPU, network, EBS, and status-check metrics are standard EC2 CloudWatch signals. Guest memory and filesystem usage are included only when the customer has installed and configured the CloudWatch Agent.',
      'CloudWatch Agent memory and disk metrics use the CWAgent namespace and the mem_used_percent and disk_used_percent metric names. CloudBill reads up to three memory dimension series and ten filesystem series per instance, reporting the highest observed series summaries; agent dimensions and collection configuration vary, and missing series are unavailable.',
      'Disk utilization summarizes up to 10 discovered filesystem series per instance and reports the highest observed average and peak across those series; review mount labels and workload-specific requirements before acting.',
      'Network and EBS values are hourly sums averaged across available hourly datapoints and are not throughput capacity measurements.',
      'EBS metrics may be unavailable for some instance/storage configurations; missing metrics are returned as unavailable, not zero.',
      'A low-CPU result is an investigation lead, not proof of an idle or oversized instance.',
      'CloudWatch metrics may be delayed or sparse. Instances without sufficient CPU history are not classified.',
      'No customer resources are modified by this check.',
    ],
  };
}

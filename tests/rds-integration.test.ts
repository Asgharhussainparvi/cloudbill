import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rdsSend: vi.fn(), cloudWatchSend: vi.fn(), rdsConfig: undefined as unknown, cloudWatchConfig: undefined as unknown }));

vi.mock('@aws-sdk/client-rds', () => ({
  RDSClient: class { constructor(config: unknown) { mocks.rdsConfig = config; } send(command: { constructor: { name: string }; input: Record<string, unknown> }) { return mocks.rdsSend(command); } },
  DescribeDBInstancesCommand: class { input: Record<string, unknown>; constructor(input: Record<string, unknown>) { this.input = input; } },
}));

vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { constructor(config: unknown) { mocks.cloudWatchConfig = config; } send(command: { constructor: { name: string }; input: Record<string, unknown> }) { return mocks.cloudWatchSend(command); } },
  GetMetricStatisticsCommand: class { input: Record<string, unknown>; constructor(input: Record<string, unknown>) { this.input = input; } },
}));

describe('RDS CloudWatch adapter integration', () => {
  beforeEach(() => {
    mocks.rdsSend.mockReset();
    mocks.cloudWatchSend.mockReset();
    mocks.rdsSend.mockResolvedValue({ DBInstances: [{
      DBInstanceIdentifier: 'cloudbill-test-db', Engine: 'postgres', DBInstanceClass: 'db.t3.micro',
      DBInstanceStatus: 'available', MultiAZ: false, AllocatedStorage: 20,
    }] });
    mocks.cloudWatchSend.mockResolvedValue({ Datapoints: [] });
  });

  it('uses paginated RDS inventory and returns unavailable telemetry as null rather than zero', async () => {
    mocks.rdsSend
      .mockResolvedValueOnce({ DBInstances: [{ DBInstanceIdentifier: 'db-one' }], Marker: 'next-page' })
      .mockResolvedValueOnce({ DBInstances: [{ DBInstanceIdentifier: 'db-two' }] });

    const { inspectRds } = await import('../lib/rds');
    const result = await inspectRds({
      credentials: { accessKeyId: 'temporary', secretAccessKey: 'temporary', sessionToken: 'temporary' },
      region: 'us-east-1', now: new Date('2026-12-09T00:00:00.000Z'),
    });

    expect(mocks.rdsSend).toHaveBeenCalledTimes(2);
    expect(mocks.rdsConfig).toMatchObject({ maxAttempts: 4 });
    expect(mocks.cloudWatchConfig).toMatchObject({ maxAttempts: 4 });
    expect(mocks.rdsSend.mock.calls[1][0].input).toMatchObject({ Marker: 'next-page' });
    expect(result.instances.map((instance) => instance.dbInstanceIdentifier)).toEqual(['db-one', 'db-two']);
    expect(result.instances.every((instance) => instance.averageCpuPercent === null
      && instance.averageConnections === null
      && instance.minimumFreeStorageGiB === null
      && instance.classification === 'no_conclusion')).toBe(true);
    const cpuCall = mocks.cloudWatchSend.mock.calls
      .map(([command]) => command as { constructor: { name: string }; input: Record<string, unknown> })
      .find((command) => command.input.MetricName === 'CPUUtilization');
    expect(cpuCall?.input).toMatchObject({ Namespace: 'AWS/RDS', Period: 3600, Statistics: ['Average', 'Maximum'] });
  });
});

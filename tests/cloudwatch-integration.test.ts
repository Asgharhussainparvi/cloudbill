import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ ec2Send: vi.fn(), cloudWatchSend: vi.fn(), ec2Config: undefined as unknown, cloudWatchConfig: undefined as unknown }));

vi.mock('@aws-sdk/client-ec2', () => ({
  EC2Client: class { constructor(config: unknown) { mocks.ec2Config = config; } send(command: { constructor: { name: string }; input: Record<string, unknown> }) { return mocks.ec2Send(command); } },
  DescribeInstancesCommand: class { input: Record<string, unknown>; constructor(input: Record<string, unknown>) { this.input = input; } },
}));

vi.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: class { constructor(config: unknown) { mocks.cloudWatchConfig = config; } send(command: { constructor: { name: string }; input: Record<string, unknown> }) { return mocks.cloudWatchSend(command); } },
  GetMetricStatisticsCommand: class { input: Record<string, unknown>; constructor(input: Record<string, unknown>) { this.input = input; } },
  ListMetricsCommand: class { input: Record<string, unknown>; constructor(input: Record<string, unknown>) { this.input = input; } },
}));

describe('EC2 CloudWatch adapter integration', () => {
  beforeEach(() => {
    mocks.ec2Send.mockReset();
    mocks.cloudWatchSend.mockReset();
    mocks.ec2Send.mockResolvedValue({
      Reservations: [{ Instances: [{ InstanceId: 'i-0123456789abcdef0', InstanceType: 't3.micro', Tags: [{ Key: 'Name', Value: 'web' }] }] }],
    });
    mocks.cloudWatchSend.mockImplementation((command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      if (command.constructor.name === 'ListMetricsCommand') return Promise.resolve({ Metrics: [] });
      if (command.constructor.name === 'GetMetricStatisticsCommand' && command.input.MetricName === 'CPUUtilization') {
        return Promise.resolve({ Datapoints: Array.from({ length: 200 }, () => ({ Average: 3, Maximum: 15 })) });
      }
      return Promise.resolve({ Datapoints: [] });
    });
  });

  it('uses scoped EC2 inventory and CloudWatch namespace requests, leaving agent metrics unavailable when absent', async () => {
    const { inspectEc2Cpu } = await import('../lib/cloudwatch');
    const result = await inspectEc2Cpu({
      credentials: { accessKeyId: 'temporary', secretAccessKey: 'temporary', sessionToken: 'temporary' },
      region: 'us-east-1', now: new Date('2026-12-09T00:00:00.000Z'),
    });
    expect(mocks.ec2Send).toHaveBeenCalledTimes(1);
    expect(mocks.ec2Config).toMatchObject({ maxAttempts: 4 });
    expect(mocks.cloudWatchConfig).toMatchObject({ maxAttempts: 4 });
    expect(mocks.cloudWatchSend).toHaveBeenCalled();
    expect(result.instances[0]).toMatchObject({
      instanceId: 'i-0123456789abcdef0',
      memoryUsedPercentAverage: null,
      diskUsedPercentMaxAverage: null,
      diskMounts: [],
      classification: 'investigate_low_cpu',
    });
    const cpuCall = mocks.cloudWatchSend.mock.calls
      .map(([command]) => command as { constructor: { name: string }; input: Record<string, unknown> })
      .find((command) => command.constructor.name === 'GetMetricStatisticsCommand' && command.input.MetricName === 'CPUUtilization');
    expect(cpuCall?.input).toMatchObject({ Namespace: 'AWS/EC2', Period: 3600, Statistics: ['Average', 'Maximum'] });
    const agentDiscovery = mocks.cloudWatchSend.mock.calls
      .map(([command]) => command as { constructor: { name: string }; input: Record<string, unknown> })
      .filter((command) => command.constructor.name === 'ListMetricsCommand');
    expect(agentDiscovery).toHaveLength(2);
    expect(agentDiscovery.map((command) => command.input.MetricName).sort()).toEqual(['disk_used_percent', 'mem_used_percent']);
  });
});

it('follows EC2 inventory pagination while keeping the scan bounded', async () => {
  mocks.ec2Send.mockReset();
  mocks.cloudWatchSend.mockReset();
  mocks.ec2Send
    .mockResolvedValueOnce({
      Reservations: [{ Instances: [{ InstanceId: 'i-00000000000000001', InstanceType: 't3.micro' }] }],
      NextToken: 'page-2',
    })
    .mockResolvedValueOnce({
      Reservations: [{ Instances: [{ InstanceId: 'i-00000000000000002', InstanceType: 't3.small' }] }],
    });
  mocks.cloudWatchSend.mockResolvedValue({ Datapoints: [] });

  const { inspectEc2Cpu } = await import('../lib/cloudwatch');
  const result = await inspectEc2Cpu({
    credentials: { accessKeyId: 'temporary', secretAccessKey: 'temporary', sessionToken: 'temporary' },
    region: 'us-east-1', now: new Date('2026-12-09T00:00:00.000Z'),
  });

  expect(mocks.ec2Send).toHaveBeenCalledTimes(2);
  expect(mocks.ec2Send.mock.calls[1][0].input).toMatchObject({ NextToken: 'page-2' });
  expect(result.instances.map((instance) => instance.instanceId)).toEqual([
    'i-00000000000000001', 'i-00000000000000002',
  ]);
  expect(result.instances.every((instance) => instance.classification === 'no_conclusion')).toBe(true);
});

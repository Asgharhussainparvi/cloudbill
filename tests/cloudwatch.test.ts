import { describe, expect, it } from 'vitest';
import { classifyCpuEvidence } from '../lib/cloudwatch-analysis';

describe('CloudWatch EC2 CPU evidence classification', () => {
  it('flags a low-CPU investigation only with a complete minimum sample', () => {
    const result = classifyCpuEvidence({ datapoints: 200, averageCpuPercent: 4.5, peakCpuPercent: 22 });
    expect(result.classification).toBe('investigate_low_cpu');
    expect(result.reason).toContain('Review workload patterns');
  });

  it('does not classify sparse telemetry', () => {
    const result = classifyCpuEvidence({ datapoints: 167, averageCpuPercent: 2, peakCpuPercent: 5 });
    expect(result.classification).toBe('no_conclusion');
    expect(result.reason).toContain('Insufficient CPU history');
  });

  it('does not classify low average CPU when observed peaks are high', () => {
    const result = classifyCpuEvidence({ datapoints: 336, averageCpuPercent: 3, peakCpuPercent: 78 });
    expect(result.classification).toBe('no_conclusion');
  });

  it('does not classify missing metrics', () => {
    const result = classifyCpuEvidence({ datapoints: 0, averageCpuPercent: null, peakCpuPercent: null });
    expect(result.classification).toBe('no_conclusion');
  });
});

describe('CloudWatch hourly metric summaries', () => {
  it('converts byte sums to MiB per observed hour and ignores invalid values', async () => {
    const { summarizeHourlyMetric } = await import('../lib/cloudwatch-analysis');
    const result = summarizeHourlyMetric([1024 * 1024, 2 * 1024 * 1024, null, Number.NaN, -1], 1024 * 1024);
    expect(result).toEqual({ average: 1.5, peak: 2, datapoints: 2 });
  });

  it('returns unavailable metrics rather than converting missing data to zero', async () => {
    const { summarizeHourlyMetric } = await import('../lib/cloudwatch-analysis');
    expect(summarizeHourlyMetric([null, undefined, Number.NaN])).toEqual({ average: null, peak: null, datapoints: 0 });
  });
});

describe('RDS CloudWatch activity evidence', () => {
  it('requires paired CPU and connection history before flagging low activity', async () => {
    const { classifyRdsActivity } = await import('../lib/rds-analysis');
    const result = classifyRdsActivity({ cpuDatapoints: 200, averageCpuPercent: 3, peakCpuPercent: 18, connectionDatapoints: 200, averageConnections: 1.2, peakConnections: 8 });
    expect(result.classification).toBe('review_low_activity');
    expect(result.reason).toContain('Review application schedules');
  });

  it('does not classify sparse or missing RDS metrics', async () => {
    const { classifyRdsActivity } = await import('../lib/rds-analysis');
    const result = classifyRdsActivity({ cpuDatapoints: 336, averageCpuPercent: 1, peakCpuPercent: 5, connectionDatapoints: 100, averageConnections: 0, peakConnections: 0 });
    expect(result.classification).toBe('no_conclusion');
    expect(result.reason).toContain('Insufficient CPU or connection history');
  });

  it('does not classify low CPU when database connection peaks are elevated', async () => {
    const { classifyRdsActivity } = await import('../lib/rds-analysis');
    const result = classifyRdsActivity({ cpuDatapoints: 336, averageCpuPercent: 3, peakCpuPercent: 15, connectionDatapoints: 336, averageConnections: 2, peakConnections: 65 });
    expect(result.classification).toBe('no_conclusion');
  });

  it('converts latency seconds to milliseconds and preserves unavailable metrics', async () => {
    const { summarizeRdsMetric } = await import('../lib/rds-analysis');
    expect(summarizeRdsMetric([0.001, 0.003], 0.001).average).toBe(2);
    expect(summarizeRdsMetric([null, undefined]).average).toBeNull();
  });
});


describe('CloudWatch Agent metric summaries', () => {
  it('reports the highest filesystem utilization across discovered mounts', async () => {
    const { summarizeAgentSeries } = await import('../lib/cloudwatch-analysis');
    expect(summarizeAgentSeries([
      { average: 40.25, peak: 55, mount: '/' },
      { average: 72.5, peak: 91, mount: '/data' },
    ])).toEqual({ average: 72.5, peak: 91, mounts: ['/', '/data'] });
  });

  it('preserves missing agent telemetry as unavailable, not zero', async () => {
    const { summarizeAgentSeries } = await import('../lib/cloudwatch-analysis');
    expect(summarizeAgentSeries([{ average: null, peak: null, mount: '/' }])).toEqual({ average: null, peak: null, mounts: [] });
  });
});

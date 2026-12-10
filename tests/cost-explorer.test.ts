import { describe, expect, it } from 'vitest';
import { CostQuerySchema } from '../lib/cost-explorer';
import { buildCostOpportunities } from '../lib/recommendations';

describe('CostQuerySchema', () => {
  it('accepts a valid daily service query', () => {
    expect(CostQuerySchema.safeParse({ start: '2026-01-01', end: '2026-02-01', granularity: 'DAILY', groupBy: 'SERVICE', metric: 'UnblendedCost' }).success).toBe(true);
  });
  it('accepts each persisted Cost Explorer dimension', () => {
    for (const groupBy of ['SERVICE', 'REGION', 'USAGE_TYPE', 'LINKED_ACCOUNT']) {
      expect(CostQuerySchema.safeParse({ start: '2026-01-01', end: '2026-02-01', groupBy }).success).toBe(true);
    }
  });
  it('rejects unsupported dimensions', () => {
    expect(CostQuerySchema.safeParse({ start: '2026-01-01', end: '2026-02-01', groupBy: 'INSTANCE_TYPE' }).success).toBe(false);
  });
  it('rejects reversed dates and excessive windows', () => {
    expect(CostQuerySchema.safeParse({ start: '2026-02-01', end: '2026-01-01' }).success).toBe(false);
    expect(CostQuerySchema.safeParse({ start: '2024-01-01', end: '2026-01-01' }).success).toBe(false);
  });
});

describe('buildCostOpportunities', () => {
  it('creates an investigation, not a savings claim, for rising EC2 costs', () => {
    const [item] = buildCostOpportunities([{ service: 'Amazon Elastic Compute Cloud - Compute', currentAmount: 180, previousAmount: 100, currency: 'USD' }]);
    expect(item.title).toContain('EC2');
    expect(item.estimatedMonthlySavings).toBeNull();
    expect(item.classification).toBe('investigation');
  });
  it('does not label unknown idle state from cost-only data', () => {
    const [item] = buildCostOpportunities([{ service: 'Amazon S3', currentAmount: 50, currency: 'USD' }]);
    expect(item.evidence.join(' ')).toContain('does not establish resource utilization');
  });
  it('ignores invalid numeric data', () => {
    expect(buildCostOpportunities([{ service: 'Amazon EC2', currentAmount: Number.NaN, currency: 'USD' }])).toHaveLength(0);
  });
});

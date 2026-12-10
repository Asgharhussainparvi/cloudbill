import { describe, expect, it } from 'vitest';
import { buildCostOpportunities } from '../lib/recommendations';

describe('cost investigation recommendations', () => {
  it('flags a material increase for a dynamically named service', () => {
    const result = buildCostOpportunities([{ service: 'Amazon Managed Streaming for Apache Kafka', currentAmount: 150, previousAmount: 100, currency: 'USD' }]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ confidence: 'medium', classification: 'investigation', estimatedMonthlySavings: null });
    expect(result[0].evidence).toContain('Billing data alone does not establish resource utilization or prove avoidable spend.');
  });

  it('creates a service-specific investigation without claiming savings', () => {
    const result = buildCostOpportunities([{ service: 'Amazon EC2', currentAmount: 80, previousAmount: 75, currency: 'USD' }]);
    expect(result[0]).toMatchObject({ title: 'Investigate EC2 compute spend', confidence: 'low', estimatedMonthlySavings: null });
    expect(result[0].nextStep).toContain('CloudWatch');
  });

  it('ignores invalid and negative current amounts', () => {
    expect(buildCostOpportunities([{ service: 'EC2', currentAmount: -2, currency: 'USD' }, { service: 'S3', currentAmount: Number.NaN, currency: 'USD' }])).toEqual([]);
  });
});

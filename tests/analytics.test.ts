import { describe, expect, it } from 'vitest';
import { detectServiceAnomalies, forecastMonthEnd } from '@/lib/analytics';

describe('billing analytics', () => {
  it('detects a material service spike after sufficient history', () => {
    const history = Array.from({ length: 21 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
      service: 'Amazon EC2', amount: 10, currency: 'USD',
    }));
    history.push({ date: '2026-01-22', service: 'Amazon EC2', amount: 100, currency: 'USD' });
    expect(detectServiceAnomalies(history)).toMatchObject([{ service: 'Amazon EC2', amount: 100, baseline: 10, confidence: 'HIGH' }]);
  });

  it('does not report a spike with insufficient history', () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({ date: `2026-01-0${index + 1}`, service: 'S3', amount: index === 4 ? 500 : 5, currency: 'USD' }));
    expect(detectServiceAnomalies(rows)).toEqual([]);
  });

  it('forecasts month end with a volatility range', () => {
    expect(forecastMonthEnd([10, 20, 30], 3, 30)).toMatchObject({ projected: 600, averageDaily: 20, observedDays: 3 });
  });

  it('withholds forecasts for fewer than three observed days', () => {
    expect(forecastMonthEnd([10, 20], 2, 30)).toBeNull();
  });
});

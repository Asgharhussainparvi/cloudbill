import { describe, it, expect } from 'vitest';
import { aggregateServices, detectSimpleAnomaly, forecastMonthToDate, percentageChange, sumCosts } from '../lib/billing';
describe('billing calculations',()=>{
 it('sums costs deterministically',()=>expect(sumCosts([1.2,2.3])).toBeCloseTo(3.5));
 it('rejects non-finite cost values',()=>expect(()=>sumCosts([NaN])).toThrow());
 it('handles a zero baseline without division by zero',()=>expect(percentageChange(10,0)).toBeNull());
 it('calculates period change',()=>expect(percentageChange(150,100)).toBe(50));
 it('projects a month from observed daily costs',()=>expect(forecastMonthToDate([{date:'1',amount:10},{date:'2',amount:20}],30)).toBe(450));
 it('aggregates dynamically discovered services',()=>expect(aggregateServices([{service:'EC2',amount:2},{service:'S3',amount:3},{service:'EC2',amount:4}])).toEqual([{service:'EC2',amount:6},{service:'S3',amount:3}]));
 it('requires both a material and percentage increase for a simple anomaly',()=>expect(detectSimpleAnomaly(150,100).isAnomaly).toBe(true));
});

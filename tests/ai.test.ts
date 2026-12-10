import { describe, expect, it } from 'vitest';
import { hasUnsupportedNumbers } from '../lib/ai-safety';

const base = { summary: 'Cloud spend is concentrated in a few services.', findings: [], actions: [], caveats: [] };

describe('Bedrock narrative safety', () => {
  it('rejects invented standalone financial figures', () => {
    expect(hasUnsupportedNumbers({ ...base, summary: 'Costs increased by 27% across the selected period.' }, [])).toBe(true);
    expect(hasUnsupportedNumbers({ ...base, summary: 'The bill includes $240 in additional charges.' }, [])).toBe(true);
  });
  it('allows digits that are part of actual AWS service names', () => {
    expect(hasUnsupportedNumbers({ ...base, summary: 'EC2 and S3 are the main services to investigate.' }, ['Amazon EC2', 'Amazon S3'])).toBe(false);
    expect(hasUnsupportedNumbers({ ...base, summary: 'Route 53 usage is worth reviewing.' }, ['Amazon Route 53'])).toBe(false);
  });
});

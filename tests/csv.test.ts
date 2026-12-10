import { describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../lib/csv';

describe('CSV export safety', () => {
  it('quotes cells and doubles embedded quotes', () => {
    expect(csvCell('Amazon "EC2", Inc.')).toBe('"Amazon ""EC2"", Inc."');
  });

  it('neutralizes spreadsheet formulas after leading whitespace', () => {
    expect(csvCell('  =HYPERLINK("https://bad.example")')).toBe('"\'  =HYPERLINK(""https://bad.example"")"');
    expect(csvCell('=1+1')).toBe('"\'=1+1"');
    expect(csvCell('-1.25')).toBe('"-1.25"');
  });

  it('writes CRLF-delimited rows', () => {
    expect(toCsv([['service', 'amount'], ['S3', '2.50']])).toBe('"service","amount"\r\n"S3","2.50"\r\n');
  });
});

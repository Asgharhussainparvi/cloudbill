export type NumericClaimText = {
  summary: string;
  findings: string[];
  actions: string[];
  caveats: string[];
};

/** Reject standalone figures while allowing digits embedded in actual AWS service names. */
export function hasUnsupportedNumbers(value: NumericClaimText, serviceNames: string[]): boolean {
  let text = [value.summary, ...value.findings, ...value.actions, ...value.caveats].join(' ');
  for (const serviceName of serviceNames) {
    if (!serviceName) continue;
    text = text.split(serviceName).join('');
    text = text.split(serviceName.replace(/^Amazon\s+/i, '')).join('');
  }
  return /(?:[$€£]\s*\d|\b\d[\d,]*(?:\.\d+)?\s*%?|\b\d[\d,]*(?:\.\d+)?\s*(?:USD|dollars?)\b)/i.test(text);
}

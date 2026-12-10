/** Escape a CSV cell and neutralize spreadsheet formula prefixes. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value == null ? '' : String(value);
  const isNumeric = typeof value === 'number' || /^-?\d+(?:\.\d+)?$/.test(text.trim());
  if (!isNumeric && /^[\s\u0000-\u001f]*[=+@\-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

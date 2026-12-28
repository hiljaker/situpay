export function csvEscape(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const lines = [header.join(','), ...rows.map((row) => row.map(csvEscape).join(','))];
  return `${lines.join('\n')}\n`;
}

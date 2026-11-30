export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Oxford-comma list with an optional cap, e.g. "A, B and 3 more". */
export function listOf(items: string[], max = 4): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  const shown = items.slice(0, max);
  const remaining = items.length - shown.length;
  if (remaining > 0) return `${shown.join(', ')} and ${remaining} more`;
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function uniq<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

export function sortStrings(values: Iterable<string>): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

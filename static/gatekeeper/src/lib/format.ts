import type { CoverageState, ReadinessStatus, RiskLevel, Severity } from '../types';

const MINUTE = 60_000;

export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'unknown';
  const diff = now - t;
  const future = diff < 0;
  const minutes = Math.round(Math.abs(diff) / MINUTE);
  let text: string;
  if (minutes < 1) return 'just now';
  if (minutes < 60) text = `${minutes} min`;
  else if (minutes < 60 * 24) text = `${Math.round(minutes / 60)} h`;
  else {
    const days = Math.round(minutes / (60 * 24));
    text = `${days} day${days === 1 ? '' : 's'}`;
  }
  return future ? `in ${text}` : `${text} ago`;
}

export function formatDate(value: string | undefined): string {
  if (!value) return '—';
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(value: string | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** "in 6 days", "today", "3 days overdue" for a YYYY-MM-DD release date. */
export function releaseDueText(releaseDate: string | undefined, released: boolean, now: Date = new Date()): string {
  if (released) return 'Released';
  if (!releaseDate) return 'No release date';
  const due = new Date(`${releaseDate}T00:00:00`);
  if (Number.isNaN(due.getTime())) return releaseDate;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((due.getTime() - today.getTime()) / (24 * 60 * MINUTE));
  if (days === 0) return 'Due today';
  if (days > 0) return `Due in ${days} day${days === 1 ? '' : 's'}`;
  return `${-days} day${days === -1 ? '' : 's'} overdue`;
}

export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  elevated: 'Elevated',
  high: 'High',
  critical: 'Critical',
};

export const RISK_LEVEL_COLOR: Record<RiskLevel, string> = {
  low: 'var(--ds-background-success-bold, #1f845a)',
  moderate: 'var(--ds-chart-yellow-bold, #b38600)',
  elevated: 'var(--ds-chart-orange-bold, #e56910)',
  high: 'var(--ds-background-danger-bold, #c9372c)',
  critical: 'var(--ds-chart-red-bolder, #ae2e24)',
};

export const STATUS_DESCRIPTION: Record<ReadinessStatus, string> = {
  GO: 'No release-blocking risks and enough verified evidence.',
  GO_WITH_CONDITIONS: 'No gate triggered, but risks need sign-off before deploying.',
  NO_GO: 'A release-blocking risk exists or the score is above the No-Go threshold.',
  NEEDS_INVESTIGATION: 'Not enough verified evidence to recommend Go.',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
};

export const COVERAGE_LABEL: Record<CoverageState, string> = {
  complete: 'Verified',
  empty: 'Nothing linked',
  partial: 'Partial',
  unavailable: 'Unavailable',
  not_configured: 'Not configured',
  error: 'Error',
};

export function coverageTone(state: CoverageState): 'success' | 'warning' | 'danger' | 'neutral' | 'info' {
  switch (state) {
    case 'complete':
      return 'success';
    case 'empty':
      return 'info';
    case 'partial':
      return 'warning';
    case 'error':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function confidenceTone(score: number): 'success' | 'warning' | 'danger' {
  if (score >= 80) return 'success';
  if (score >= 60) return 'warning';
  return 'danger';
}

/** Sentence case, as in Atlassian's design language: "runbooks and documentation" → "Runbooks and documentation". */
export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function points(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

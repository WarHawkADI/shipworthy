/**
 * Shared primitive types used across the engine, integrations, actions and UI.
 * These contracts are imported by the Custom UI as type-only imports, so this
 * file must stay free of runtime dependencies.
 */

/** Where release data comes from. Demo data is never mixed with live data. */
export type DataSourceMode = 'live' | 'demo';

/** The concrete system that produced a piece of evidence. */
export type EvidenceSource =
  | 'demo'
  | 'jira'
  | 'teamwork-graph'
  | 'confluence'
  | 'compass'
  | 'app-storage';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export const SEVERITY_ORDER: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

/** Records which system produced an evidence item and when it was fetched. */
export interface Provenance {
  source: EvidenceSource;
  fetchedAt: string;
  /** Human readable description of the query or endpoint used. */
  detail?: string;
}

export type StatusCategory = 'new' | 'indeterminate' | 'done' | 'unknown';

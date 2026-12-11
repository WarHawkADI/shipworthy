import type { Provenance, Severity } from './common';

/** Scoring buckets. Each has an explicit weight and penalty cap in the policy. */
export type RiskCategory =
  | 'blocking_dependency'
  | 'vulnerability'
  | 'failed_deployment'
  | 'unmerged_pull_request'
  | 'component_health'
  | 'incomplete_scope'
  | 'component_ownership'
  | 'missing_runbook'
  | 'stale_documentation'
  | 'missing_evidence';

export const RISK_CATEGORIES: readonly RiskCategory[] = [
  'blocking_dependency',
  'vulnerability',
  'failed_deployment',
  'unmerged_pull_request',
  'component_health',
  'incomplete_scope',
  'component_ownership',
  'missing_runbook',
  'stale_documentation',
  'missing_evidence',
];

export type FindingKind =
  | 'open_blocker'
  | 'open_dependency'
  | 'circular_dependency'
  | 'blocker_priority_issue'
  | 'open_vulnerability'
  | 'failed_deployment'
  | 'failed_build'
  | 'open_pull_request'
  | 'unhealthy_component'
  | 'degraded_component'
  | 'unresolved_scope'
  | 'empty_release'
  | 'unowned_component'
  | 'missing_runbook'
  | 'stale_runbook'
  | 'evidence_unavailable'
  | 'evidence_not_linked';

export type EntityType =
  | 'issue'
  | 'pull-request'
  | 'deployment'
  | 'build'
  | 'vulnerability'
  | 'component'
  | 'document'
  | 'release'
  | 'evidence';

export interface AffectedEntity {
  type: EntityType;
  key: string;
  label: string;
  url?: string;
  status?: string;
}

/** Demo-only hook that lets the UI simulate remediation of a seeded risk. */
export interface DemoRemediation {
  patchId: string;
  label: string;
}

export interface Finding {
  /** Stable identity used for de-duplication and score deltas. */
  fingerprint: string;
  kind: FindingKind;
  category: RiskCategory;
  severity: Severity;
  title: string;
  /** What was discovered. */
  discovered: string;
  /** Why it matters for this release. */
  whyItMatters: string;
  /** What the engineer should do next. */
  nextStep: string;
  /** Which entities are affected. */
  entities: AffectedEntity[];
  /** Release issues this finding is attributed to (used for issue-level risk). */
  relatedIssueKeys: string[];
  /** True when policy says this finding alone blocks the release. */
  gating: boolean;
  /** Raw points = category weight x severity multiplier. */
  points: number;
  /** Points actually contributing to the final score after caps and the 100 clamp. */
  contribution: number;
  sources: Provenance[];
  owner?: string;
  demoRemediation?: DemoRemediation;
}

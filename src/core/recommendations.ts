import type { Effort, Recommendation } from '../models/assessment';
import type { Finding, FindingKind, RiskCategory } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { round1, truncate } from '../utils/text';
import { severityRank } from './policy';
import { rawScore } from './scoring';

const EFFORT: Record<FindingKind, Effort> = {
  open_blocker: 'high',
  open_dependency: 'medium',
  circular_dependency: 'high',
  blocker_priority_issue: 'medium',
  open_vulnerability: 'medium',
  failed_deployment: 'medium',
  failed_build: 'low',
  open_pull_request: 'low',
  unhealthy_component: 'high',
  degraded_component: 'medium',
  unresolved_scope: 'high',
  empty_release: 'low',
  unowned_component: 'low',
  missing_runbook: 'medium',
  stale_runbook: 'low',
  evidence_unavailable: 'low',
  evidence_not_linked: 'medium',
};

const CATEGORY_PRIORITY: RiskCategory[] = [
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

/** Imperative recommendation title for a finding. */
export function recommendationTitle(f: Finding): string {
  const primary = f.entities[0];
  const key = primary?.key ?? '';
  const label = primary?.label ?? '';
  switch (f.kind) {
    case 'open_blocker':
    case 'open_dependency':
    case 'blocker_priority_issue':
      return `Resolve ${key}`;
    case 'circular_dependency':
      return `Break circular dependency involving ${key}`;
    case 'open_vulnerability':
      return `Patch ${key}`;
    case 'failed_deployment':
      return `Fix the failed deployment: ${label}`;
    case 'failed_build':
      return `Fix failing build “${truncate(label, 50)}”`;
    case 'open_pull_request':
      return `Merge or close “${truncate(label, 50)}”`;
    case 'unhealthy_component':
    case 'degraded_component':
      return `Restore ${key} to healthy`;
    case 'unowned_component':
      return `Assign an owner to ${key}`;
    case 'missing_runbook':
      return primary?.type === 'release' ? 'Write a release runbook' : `Write a runbook for ${key}`;
    case 'stale_runbook':
      return `Refresh “${truncate(label, 50)}”`;
    case 'unresolved_scope':
      return 'Finish or descope unfinished work';
    case 'empty_release':
      return 'Assign work items to this release';
    case 'evidence_unavailable':
      return `Restore ${label.toLowerCase()} evidence`;
    case 'evidence_not_linked':
      return `Link ${label.toLowerCase()} to Jira`;
    default:
      return f.title;
  }
}

/**
 * Build a ranked remediation plan. Each recommendation carries the exact score
 * reduction obtained by re-scoring without the finding (caps make naive
 * subtraction wrong), and gates are always ranked first.
 */
export function buildRecommendations(findings: Finding[], policy: ScoringPolicy): Recommendation[] {
  const baseline = rawScore(findings, policy);
  const drafts = findings.map((f) => {
    const without = findings.filter((x) => x.fingerprint !== f.fingerprint);
    const reduction = Math.max(0, round1(baseline - rawScore(without, policy)));
    return {
      finding: f,
      reduction,
    };
  });

  drafts.sort((a, b) => {
    if (a.finding.gating !== b.finding.gating) return a.finding.gating ? -1 : 1;
    if (b.reduction !== a.reduction) return b.reduction - a.reduction;
    const s = severityRank(a.finding.severity) - severityRank(b.finding.severity);
    if (s !== 0) return s;
    const c = CATEGORY_PRIORITY.indexOf(a.finding.category) - CATEGORY_PRIORITY.indexOf(b.finding.category);
    if (c !== 0) return c;
    return a.finding.fingerprint < b.finding.fingerprint ? -1 : 1;
  });

  return drafts.map(({ finding, reduction }, index) => ({
    id: `rec-${finding.fingerprint}`,
    rank: index + 1,
    title: recommendationTitle(finding),
    action: finding.nextStep,
    rationale: finding.whyItMatters,
    category: finding.category,
    severity: finding.severity,
    findingFingerprints: [finding.fingerprint],
    expectedScoreReduction: reduction,
    clearsGate: finding.gating,
    effort: EFFORT[finding.kind],
    owner: finding.owner,
  }));
}

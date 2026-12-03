import type { Severity } from '../models/common';
import type { RiskLevel } from '../models/assessment';
import type { CoverageState, EvidenceCategory } from '../models/evidence';
import type { RiskCategory } from '../models/finding';
import type { CategoryPolicy, GateRule, ScoringPolicy } from '../models/policy';
import { RISK_CATEGORIES } from '../models/finding';
import { EVIDENCE_CATEGORIES } from '../models/evidence';
import { SEVERITY_ORDER } from '../models/common';
import { digestOf } from '../utils/hash';

export const ENGINE_VERSION = '1.0.0';

/**
 * Default, documented scoring policy. Every number here is surfaced in the UI
 * "How this score was calculated" panel and in docs/TECHNICAL_DECISIONS.md.
 */
export const DEFAULT_POLICY: ScoringPolicy = {
  version: '2026.11-default',
  severityMultipliers: {
    critical: 1,
    high: 0.7,
    medium: 0.4,
    low: 0.15,
    info: 0,
  },
  categories: {
    blocking_dependency: { label: 'Open blocking dependencies', weight: 22, cap: 40 },
    vulnerability: { label: 'Security vulnerabilities', weight: 28, cap: 40 },
    failed_deployment: { label: 'Failed deployments & builds', weight: 18, cap: 30 },
    unmerged_pull_request: { label: 'Unmerged pull requests', weight: 12, cap: 24 },
    component_health: { label: 'Unhealthy components', weight: 14, cap: 20 },
    incomplete_scope: { label: 'Unfinished release scope', weight: 10, cap: 15 },
    component_ownership: { label: 'Missing component ownership', weight: 8, cap: 10 },
    missing_runbook: { label: 'Missing runbooks', weight: 10, cap: 15 },
    stale_documentation: { label: 'Stale documentation', weight: 8, cap: 10 },
    missing_evidence: { label: 'Missing evidence', weight: 6, cap: 15 },
  },
  riskLevels: { low: 0, moderate: 20, elevated: 40, high: 60, critical: 80 },
  thresholds: { conditionalGo: 20, noGo: 60 },
  gates: [
    { category: 'blocking_dependency', minSeverity: 'critical' },
    { category: 'vulnerability', minSeverity: 'critical' },
    { category: 'failed_deployment', minSeverity: 'critical' },
  ],
  evidence: {
    categoryWeights: {
      issues: 20,
      dependencies: 15,
      pullRequests: 15,
      builds: 5,
      deployments: 12,
      vulnerabilities: 15,
      components: 10,
      documentation: 8,
    },
    coverageCredit: {
      complete: 1,
      empty: 1,
      partial: 0.5,
      unavailable: 0,
      not_configured: 0,
      error: 0,
    },
    emptyConfidenceCredit: {
      issues: 0,
      dependencies: 1,
      pullRequests: 0.25,
      builds: 0.25,
      deployments: 0.25,
      vulnerabilities: 0.25,
      components: 0.5,
      documentation: 0.25,
    },
    requiredCategories: ['issues', 'dependencies'],
    optionalCategories: [],
    minCoveragePercent: 60,
    minConfidenceForGo: 60,
  },
  freshness: {
    freshMinutes: 60,
    agingMinutes: 24 * 60,
    agingFactor: 0.9,
    staleFactor: 0.75,
    expiredMinutes: 7 * 24 * 60,
    expiredFactor: 0.5,
  },
  documentation: { staleAfterDays: 90 },
  scope: { imminentReleaseDays: 3, unfinishedRatioMedium: 0.25 },
  blockerPriorities: ['blocker', 'highest'],
};

const RISK_LEVELS: readonly RiskLevel[] = ['low', 'moderate', 'elevated', 'high', 'critical'];
const COVERAGE_STATES: readonly CoverageState[] = [
  'complete',
  'empty',
  'partial',
  'unavailable',
  'not_configured',
  'error',
];

/**
 * Evidence sources an admin may mark as optional. Work items and dependencies
 * are what a release is, so they can never be waived.
 */
export const OPTIONAL_EVIDENCE_CATEGORIES: readonly EvidenceCategory[] = EVIDENCE_CATEGORIES.filter(
  (c) => !DEFAULT_POLICY.evidence.requiredCategories.includes(c),
);

/**
 * Whether a gap in this source is waived by policy: the source is optional and
 * it is not configured or has nothing linked. Errors, timeouts (`unavailable`)
 * and partial results are never waived, because a source the team does use
 * failing must not look safe.
 */
export function isWaivedEvidence(category: EvidenceCategory, state: CoverageState, policy: ScoringPolicy): boolean {
  return (state === 'empty' || state === 'not_configured') && policy.evidence.optionalCategories.includes(category);
}

/** Admin-configurable subset of the policy (validated before use). */
export interface PolicyOverrides {
  thresholds?: Partial<ScoringPolicy['thresholds']>;
  documentation?: Partial<ScoringPolicy['documentation']>;
  evidence?: Partial<Pick<ScoringPolicy['evidence'], 'minCoveragePercent' | 'minConfidenceForGo' | 'optionalCategories'>>;
  categories?: Partial<Record<RiskCategory, Partial<Pick<CategoryPolicy, 'weight' | 'cap'>>>>;
}

/** Keep only eligible categories, de-duplicated and in canonical order, so equal choices give equal policy versions. */
export function normalizeOptionalCategories(value: unknown): EvidenceCategory[] {
  if (!Array.isArray(value)) return [];
  return OPTIONAL_EVIDENCE_CATEGORIES.filter((c) => value.includes(c));
}

/** Digest of everything in a policy except its name, so equal settings always get the same version. */
const contentDigest = (policy: ScoringPolicy) => digestOf({ ...policy, version: undefined });

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Merge validated overrides onto the default policy. Unknown keys are ignored
 * and numbers are clamped, so stored settings can never break scoring.
 */
export function resolvePolicy(overrides?: PolicyOverrides | null): ScoringPolicy {
  if (!overrides) return DEFAULT_POLICY;
  const base = DEFAULT_POLICY;
  const conditionalGo = clampNumber(overrides.thresholds?.conditionalGo, 1, 99, base.thresholds.conditionalGo);
  const noGo = clampNumber(overrides.thresholds?.noGo, conditionalGo + 1, 100, Math.max(base.thresholds.noGo, conditionalGo + 1));

  const categories = { ...base.categories };
  for (const category of RISK_CATEGORIES) {
    const o = overrides.categories?.[category];
    if (!o) continue;
    const current = base.categories[category];
    categories[category] = {
      label: current.label,
      weight: clampNumber(o.weight, 0, 100, current.weight),
      cap: clampNumber(o.cap, 0, 100, current.cap),
    };
  }

  const resolved: ScoringPolicy = {
    ...base,
    categories,
    thresholds: { conditionalGo, noGo },
    documentation: {
      staleAfterDays: clampNumber(overrides.documentation?.staleAfterDays, 7, 730, base.documentation.staleAfterDays),
    },
    evidence: {
      ...base.evidence,
      minCoveragePercent: clampNumber(overrides.evidence?.minCoveragePercent, 0, 100, base.evidence.minCoveragePercent),
      minConfidenceForGo: clampNumber(overrides.evidence?.minConfidenceForGo, 0, 100, base.evidence.minConfidenceForGo),
      optionalCategories: normalizeOptionalCategories(overrides.evidence?.optionalCategories),
    },
  };
  // A customised policy is named after its content: different settings never share a version, and settings equal to the default keep the default version.
  const digest = contentDigest(resolved);
  return digest === contentDigest(base) ? base : { ...resolved, version: `${base.version}+custom.${digest.slice(0, 8)}` };
}

/** Lower index = more severe. */
export function severityRank(severity: Severity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  return severityRank(a) <= severityRank(b) ? a : b;
}

export function isGating(category: RiskCategory, severity: Severity, gates: readonly GateRule[]): boolean {
  return gates.some((g) => g.category === category && severityRank(severity) <= severityRank(g.minSeverity));
}

export function riskLevelFor(score: number, policy: ScoringPolicy): RiskLevel {
  let level: RiskLevel = 'low';
  for (const candidate of RISK_LEVELS) {
    if (score >= policy.riskLevels[candidate]) level = candidate;
  }
  return level;
}

/** Sanity checks used by tests and at startup; returns a list of problems. */
export function validatePolicy(policy: ScoringPolicy): string[] {
  const problems: string[] = [];
  const weightSum = EVIDENCE_CATEGORIES.reduce((sum, c) => sum + policy.evidence.categoryWeights[c], 0);
  if (Math.abs(weightSum - 100) > 0.001) problems.push(`Evidence category weights sum to ${weightSum}, expected 100`);
  for (const state of COVERAGE_STATES) {
    const credit = policy.evidence.coverageCredit[state];
    if (credit < 0 || credit > 1) problems.push(`Coverage credit for ${state} must be within 0..1`);
  }
  if (policy.thresholds.conditionalGo >= policy.thresholds.noGo) problems.push('conditionalGo must be below noGo');
  for (const category of policy.evidence.optionalCategories) {
    if (policy.evidence.requiredCategories.includes(category)) problems.push(`Required evidence category ${category} cannot be optional`);
  }
  for (const category of RISK_CATEGORIES) {
    const c = policy.categories[category];
    if (c.cap < 0 || c.weight < 0) problems.push(`Category ${category} has negative weight or cap`);
  }
  let previous = -1;
  for (const level of RISK_LEVELS) {
    if (policy.riskLevels[level] <= previous) problems.push('Risk level thresholds must increase strictly');
    previous = policy.riskLevels[level];
  }
  return problems;
}

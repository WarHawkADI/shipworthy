import {
  ASSESSMENT_SCHEMA_VERSION,
  type AssessmentEntities,
  type AssessmentStats,
  type AssessmentSummary,
  type ReleaseAssessment,
} from '../models/assessment';
import type { Severity } from '../models/common';
import type { ReleaseContext } from '../models/evidence';
import type { Finding, RiskCategory } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { digestOf } from '../utils/hash';
import { sortStrings, uniq } from '../utils/text';
import { computeConfidence, computeCoverage, computeFreshness } from './confidence';
import { computeEvidentialBounds } from './evidential';
import { componentNamesInScope, deriveFindings } from './findings';
import { analyzeReleaseGraph } from './graph';
import { normalizeContext } from './normalize';
import { DEFAULT_POLICY, ENGINE_VERSION, riskLevelFor, severityRank } from './policy';
import { determineReadiness } from './readiness';
import { buildRecommendations } from './recommendations';
import { computeOptimalRecourse, solveTargetRecourse } from './recourse';
import { scoreFindings } from './scoring';
import { computeGameTheoreticAttribution } from './shapley';
import { buildReadinessCertificate, jcsSha256 } from './transparency';
import { withRemediationPath } from './what-if';

export interface AssessOptions {
  policy?: ScoringPolicy;
  /** Evaluation time. Defaults to the context collection time for reproducibility. */
  now?: Date;
  evidenceConfigVersion?: string;
}

const ENTITY_LIMITS = {
  issues: 250,
  dependencies: 150,
  pullRequests: 100,
  builds: 60,
  deployments: 60,
  vulnerabilities: 100,
  components: 60,
  documents: 60,
} as const;

const VOLATILE_KEYS = new Set(['fetchedAt', 'collectedAt']);

function stripVolatile(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatile);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!VOLATILE_KEYS.has(k)) out[k] = stripVolatile(v);
    }
    return out;
  }
  return value;
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => {
    if (a.gating !== b.gating) return a.gating ? -1 : 1;
    if (b.contribution !== a.contribution) return b.contribution - a.contribution;
    const s = severityRank(a.severity) - severityRank(b.severity);
    if (s !== 0) return s;
    return a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0;
  });
}

function computeStats(context: ReleaseContext, findings: Finding[]): AssessmentStats {
  const count = (kind: Finding['kind']): number => findings.filter((f) => f.kind === kind).length;
  return {
    issueCount: context.issues.length,
    doneIssueCount: context.issues.filter((i) => i.statusCategory === 'done').length,
    openBlockers: count('open_blocker') + count('open_dependency') + count('blocker_priority_issue'),
    openPullRequests: count('open_pull_request'),
    failedDeployments: count('failed_deployment') + count('failed_build'),
    openVulnerabilities: count('open_vulnerability'),
    criticalVulnerabilities: findings.filter((f) => f.kind === 'open_vulnerability' && f.severity === 'critical').length,
    componentCount: context.components.length,
    unhealthyComponents: count('unhealthy_component') + count('degraded_component'),
    unownedComponents: count('unowned_component'),
    missingRunbooks: count('missing_runbook'),
    staleRunbooks: count('stale_runbook'),
    evidenceGaps: count('evidence_unavailable') + count('evidence_not_linked'),
  };
}

function trimEntities(context: ReleaseContext, warnings: string[]): AssessmentEntities {
  const take = <K extends keyof AssessmentEntities>(key: K): AssessmentEntities[K] => {
    const list = context[key] as AssessmentEntities[K];
    const limit = ENTITY_LIMITS[key];
    if (list.length > limit) {
      warnings.push(`Only the first ${limit} of ${list.length} ${key} are stored with this assessment; scoring used all of them.`);
      return list.slice(0, limit) as AssessmentEntities[K];
    }
    return list;
  };
  return {
    issues: take('issues'),
    dependencies: take('dependencies'),
    pullRequests: take('pullRequests'),
    builds: take('builds'),
    deployments: take('deployments'),
    vulnerabilities: take('vulnerabilities'),
    components: take('components'),
    documents: take('documents'),
  };
}

/**
 * The shared, deterministic assessment engine used by the Jira UI, Rovo
 * actions and MCP tools. Pure function: no I/O, no randomness.
 */
export function assessRelease(context: ReleaseContext, options: AssessOptions = {}): ReleaseAssessment {
  const policy = options.policy ?? DEFAULT_POLICY;
  const normalized = normalizeContext(context);
  const now = options.now ?? new Date(normalized.collectedAt);

  const drafts = deriveFindings(normalized, policy, now);
  const { findings: scored, breakdown } = scoreFindings(drafts, policy);
  const findings = sortFindings(scored);
  const coverage = computeCoverage(normalized.coverage, policy);
  const freshness = computeFreshness(normalized.collectedAt, now, policy);
  const confidence = computeConfidence(coverage, freshness, policy);
  const score = breakdown.score;
  const riskLevel = riskLevelFor(score, policy);
  const readiness = determineReadiness({
    findings,
    score,
    riskLevel,
    confidence,
    coverage,
    issueCount: normalized.issues.length,
    policy,
  });
  const warnings = [...normalized.warnings];
  const entities = trimEntities(normalized, warnings);
  const evidenceConfigVersion = options.evidenceConfigVersion ?? 'default';
  const digestPayload = {
    policy: policy.version,
    evidenceConfigVersion,
    context: stripVolatile({ ...normalized, warnings: [] }),
  };
  const inputDigest = digestOf(digestPayload);
  const evidenceSha256 = jcsSha256(digestPayload);
  const scopeIssueKeys = sortStrings(uniq(normalized.issues.map((i) => i.key)));
  const scopeComponentNames = sortStrings(uniq(componentNamesInScope(normalized.components, normalized.issues)));
  const projInput = { findings, confidence, coverage, issueCount: normalized.issues.length };
  const recommendations = withRemediationPath(buildRecommendations(findings, policy), projInput, policy);
  const evidential = computeEvidentialBounds(findings, coverage, freshness, policy);
  const attribution = computeGameTheoreticAttribution(findings, scopeIssueKeys, policy, evidenceSha256);
  const graph = analyzeReleaseGraph(normalized, findings);
  const recourse = computeOptimalRecourse(normalized, projInput, recommendations, readiness.status, policy, now);
  const assessmentId = `${normalized.mode}-${normalized.release.id}-${now.getTime().toString(36)}-${inputDigest.slice(0, 8)}`;
  const gatingFingerprints = findings.filter((f) => f.gating).map((f) => f.fingerprint);
  const { certificate, certificateDigest } = buildReadinessCertificate({
    assessment: {
      assessmentId,
      engineVersion: ENGINE_VERSION,
      policyVersion: policy.version,
      schemaVersion: ASSESSMENT_SCHEMA_VERSION,
      mode: normalized.mode,
      release: normalized.release,
      assessedAt: now.toISOString(),
      score,
      readiness,
      confidence,
      coverage,
      gatingFingerprints,
    },
    evidenceSha256,
    policy,
    evidential,
    graph,
    recourse,
  });

  return {
    schemaVersion: ASSESSMENT_SCHEMA_VERSION,
    assessmentId,
    engineVersion: ENGINE_VERSION,
    policyVersion: policy.version,
    evidenceConfigVersion,
    mode: normalized.mode,
    release: normalized.release,
    assessedAt: now.toISOString(),
    score,
    riskLevel,
    readiness,
    confidence,
    coverage,
    freshness,
    evidential,
    attribution,
    graph,
    recourse,
    certificate,
    certificateDigest,
    findings,
    gatingFingerprints,
    breakdown,
    recommendations,
    stats: computeStats(normalized, findings),
    entities,
    entityCounts: {
      issues: normalized.issues.length,
      dependencies: normalized.dependencies.length,
      pullRequests: normalized.pullRequests.length,
      builds: normalized.builds.length,
      deployments: normalized.deployments.length,
      vulnerabilities: normalized.vulnerabilities.length,
      components: normalized.components.length,
      documents: normalized.documents.length,
    },
    scopeIssueKeys,
    scopeComponentNames,
    warnings,
    inputDigest,
  };
}

/**
 * Re-evaluate time-dependent parts (freshness, confidence, readiness, evidential
 * ceiling widening, recourse reachability, and VSA certificate) of a cached
 * assessment. The score and findings are unchanged, but an old assessment loses
 * confidence and widens its plausible risk ceiling.
 */
export function refreshAssessment(
  assessment: ReleaseAssessment,
  now: Date,
  policy: ScoringPolicy = DEFAULT_POLICY,
): ReleaseAssessment {
  const freshness = computeFreshness(assessment.freshness.evidenceCollectedAt, now, policy);
  // Re-derived so coverage, confidence and the verdict always follow the same policy (identical when it is unchanged).
  const coverage = computeCoverage(assessment.coverage.categories, policy);
  const confidence = computeConfidence(coverage, freshness, policy);
  const readiness = determineReadiness({
    findings: assessment.findings,
    score: assessment.score,
    riskLevel: assessment.riskLevel,
    confidence,
    coverage,
    issueCount: assessment.stats.issueCount,
    policy,
  });
  const projInput = {
    findings: assessment.findings,
    confidence,
    coverage,
    issueCount: assessment.stats.issueCount,
  };
  const recommendations = withRemediationPath(assessment.recommendations, projInput, policy);
  const evidential = computeEvidentialBounds(assessment.findings, coverage, freshness, policy);
  const recourse = {
    ...assessment.recourse,
    toGoWithConditions: solveTargetRecourse(projInput, recommendations, readiness.status, 'GO_WITH_CONDITIONS', policy),
    toGo: solveTargetRecourse(projInput, recommendations, readiness.status, 'GO', policy),
  };
  const evidenceSha256 = assessment.certificate.subject[0]?.digest.sha256 ?? jcsSha256(assessment.inputDigest);
  const { certificate, certificateDigest } = buildReadinessCertificate({
    assessment: {
      ...assessment,
      coverage,
      readiness,
      confidence,
    },
    evidenceSha256,
    policy,
    evidential,
    graph: assessment.graph,
    recourse,
  });
  return { ...assessment, coverage, freshness, confidence, readiness, recommendations, evidential, recourse, certificate, certificateDigest };
}

const CATEGORY_NOUN: Record<RiskCategory, [string, string]> = {
  blocking_dependency: ['open blocking dependency', 'open blocking dependencies'],
  vulnerability: ['open vulnerability', 'open vulnerabilities'],
  failed_deployment: ['failed deployment or build', 'failed deployments or builds'],
  unmerged_pull_request: ['unmerged pull request', 'unmerged pull requests'],
  component_health: ['unhealthy component', 'unhealthy components'],
  incomplete_scope: ['scope issue', 'scope issues'],
  component_ownership: ['component without an owner', 'components without an owner'],
  missing_runbook: ['missing runbook', 'missing runbooks'],
  stale_documentation: ['stale runbook', 'stale runbooks'],
  missing_evidence: ['evidence gap', 'evidence gaps'],
};

/**
 * Category-level reasons that never include entity titles, so summaries can be
 * shared (decision audit, lists) without leaking content a viewer cannot see.
 */
export function aggregateReasons(findings: Finding[]): string[] {
  const byCategory = new Map<RiskCategory, { count: number; worst: Severity }>();
  for (const f of findings) {
    if (f.severity === 'info') continue;
    const entry = byCategory.get(f.category);
    if (!entry) byCategory.set(f.category, { count: 1, worst: f.severity });
    else {
      entry.count += 1;
      if (severityRank(f.severity) < severityRank(entry.worst)) entry.worst = f.severity;
    }
  }
  return [...byCategory.entries()]
    .sort((a, b) => severityRank(a[1].worst) - severityRank(b[1].worst) || b[1].count - a[1].count)
    .map(([category, { count, worst }]) => {
      const [one, many] = CATEGORY_NOUN[category];
      return `${count} ${count === 1 ? one : many} (worst: ${worst})`;
    });
}

export function summarizeAssessment(a: ReleaseAssessment): AssessmentSummary {
  const countsByCategory: Partial<Record<RiskCategory, number>> = {};
  const countsBySeverity: Partial<Record<Severity, number>> = {};
  for (const f of a.findings) {
    countsByCategory[f.category] = (countsByCategory[f.category] ?? 0) + 1;
    countsBySeverity[f.severity] = (countsBySeverity[f.severity] ?? 0) + 1;
  }
  return {
    assessmentId: a.assessmentId,
    assessedAt: a.assessedAt,
    policyVersion: a.policyVersion,
    evidenceConfigVersion: a.evidenceConfigVersion,
    certificateDigest: a.certificateDigest,
    mode: a.mode,
    score: a.score,
    riskLevel: a.riskLevel,
    status: a.readiness.status,
    headline: a.readiness.headline,
    reasons: aggregateReasons(a.findings).slice(0, 6),
    confidence: a.confidence.score,
    coveragePercent: a.coverage.percent,
    blockerCount: a.gatingFingerprints.length,
    findingCount: a.findings.filter((f) => f.severity !== 'info').length,
    countsByCategory,
    countsBySeverity,
  };
}

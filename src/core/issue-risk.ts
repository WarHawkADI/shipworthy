import type { ReadinessStatus, ReleaseAssessment, RiskLevel } from '../models/assessment';
import type { DataSourceMode } from '../models/common';
import type {
  BuildEvidence,
  ComponentEvidence,
  DependencyEvidence,
  DeploymentEvidence,
  IssueEvidence,
  PullRequestEvidence,
  VulnerabilityEvidence,
} from '../models/evidence';
import type { Finding } from '../models/finding';
import type { ReleaseSummary } from '../models/release';
import { round1 } from '../utils/text';

export interface AttributedFinding extends Finding {
  /** Share of the finding's contribution attributed to this issue. */
  attributedPoints: number;
}

export interface IssueRiskView {
  issueKey: string;
  issue?: IssueEvidence;
  mode: DataSourceMode;
  release: ReleaseSummary;
  assessmentId: string;
  assessedAt: string;
  releaseScore: number;
  releaseRiskLevel: RiskLevel;
  releaseStatus: ReadinessStatus;
  releaseHeadline: string;
  /** Points of the release score attributed to this issue. */
  contribution: number;
  /** Percentage of the release score attributed to this issue. */
  shareOfReleaseRisk: number;
  /** 1 = the issue contributing most risk to the release; undefined when it contributes none. */
  rank?: number;
  rankedIssueCount: number;
  findings: AttributedFinding[];
  blockedBy: DependencyEvidence[];
  blocks: DependencyEvidence[];
  components: ComponentEvidence[];
  pullRequests: PullRequestEvidence[];
  deployments: DeploymentEvidence[];
  builds: BuildEvidence[];
  vulnerabilities: VulnerabilityEvidence[];
  /** False when the work item was not part of the evidence behind this assessment, so its own risk is unknown. */
  inAssessedScope: boolean;
  /** Why the work item is outside the assessed scope. Set only when `inAssessedScope` is false. */
  scopeNote?: string;
}

/** True when the work item was part of the evidence behind the assessment. */
export function wasIssueAssessed(assessment: ReleaseAssessment, issueKey: string): boolean {
  return assessment.scopeIssueKeys.includes(issueKey.trim().toUpperCase());
}

/** True when the release had more work items than the data source analysed. */
export function isIssueScopeCapped(assessment: ReleaseAssessment): boolean {
  return assessment.coverage.categories.find((c) => c.category === 'issues')?.state === 'partial';
}

function scopeNoteFor(assessment: ReleaseAssessment, issueKey: string): string {
  const release = assessment.release.name;
  const issues = assessment.coverage.categories.find((c) => c.category === 'issues');
  if (issues?.state === 'partial') {
    return `${issueKey} was not among the ${assessment.scopeIssueKeys.length} work items analysed for ${release} (the release has more work items than the analysis limit), so its own risk is unknown.`;
  }
  if (issues?.state === 'error' || issues?.state === 'not_configured' || issues?.state === 'unavailable') {
    return `The work items of ${release} could not be read during the last assessment, so the risk of ${issueKey} is unknown.`;
  }
  return `${issueKey} was not part of ${release} when it was last assessed. Re-assess the release to include it.`;
}

/**
 * Attribute each finding's contribution evenly across its related release
 * issues, so the sum of all issue contributions never exceeds the release score.
 */
export function attributeIssueRisk(assessment: ReleaseAssessment): Map<string, number> {
  const totals = new Map<string, number>();
  for (const f of assessment.findings) {
    if (f.relatedIssueKeys.length === 0 || f.contribution <= 0) continue;
    const share = f.contribution / f.relatedIssueKeys.length;
    for (const key of f.relatedIssueKeys) totals.set(key, (totals.get(key) ?? 0) + share);
  }
  return totals;
}

/**
 * Explain how one work item contributes to its release's risk. `fallbackIssue`
 * (the work item as read for this request) is shown when the stored evidence
 * lists were trimmed or the work item is outside the assessed scope.
 */
export function buildIssueRiskView(assessment: ReleaseAssessment, rawIssueKey: string, fallbackIssue?: IssueEvidence): IssueRiskView {
  const issueKey = rawIssueKey.trim().toUpperCase();
  const inAssessedScope = wasIssueAssessed(assessment, issueKey);
  const totals = attributeIssueRisk(assessment);
  const ranked = [...totals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const rankIndex = ranked.findIndex(([k]) => k === issueKey);
  const contribution = round1(totals.get(issueKey) ?? 0);
  const findings: AttributedFinding[] = assessment.findings
    .filter((f) => f.relatedIssueKeys.includes(issueKey))
    .map((f) => ({ ...f, attributedPoints: round1(f.contribution / Math.max(1, f.relatedIssueKeys.length)) }))
    .sort((a, b) => b.attributedPoints - a.attributedPoints);

  const e = assessment.entities;
  const issue = e.issues.find((i) => i.key === issueKey) ?? (fallbackIssue?.key.toUpperCase() === issueKey ? fallbackIssue : undefined);
  const componentNames = new Set((issue?.components ?? []).map((c) => c.toLowerCase()));

  return {
    issueKey,
    issue,
    mode: assessment.mode,
    release: assessment.release,
    assessmentId: assessment.assessmentId,
    assessedAt: assessment.assessedAt,
    releaseScore: assessment.score,
    releaseRiskLevel: assessment.riskLevel,
    releaseStatus: assessment.readiness.status,
    releaseHeadline: assessment.readiness.headline,
    contribution,
    shareOfReleaseRisk: assessment.score > 0 ? Math.min(100, Math.round((contribution / assessment.score) * 100)) : 0,
    rank: rankIndex >= 0 ? rankIndex + 1 : undefined,
    rankedIssueCount: ranked.length,
    findings,
    blockedBy: e.dependencies.filter((d) => d.blockedKey === issueKey),
    blocks: e.dependencies.filter((d) => d.blockerKey === issueKey),
    components: e.components.filter(
      (c) => c.issueKeys.includes(issueKey) || componentNames.has(c.name.toLowerCase()),
    ),
    pullRequests: e.pullRequests.filter((p) => p.issueKeys.includes(issueKey)),
    deployments: e.deployments.filter((d) => d.issueKeys.includes(issueKey)),
    builds: e.builds.filter((b) => b.issueKeys.includes(issueKey)),
    vulnerabilities: e.vulnerabilities.filter(
      (v) => v.issueKeys.includes(issueKey) || v.componentNames.some((c) => componentNames.has(c.toLowerCase())),
    ),
    inAssessedScope,
    scopeNote: inAssessedScope ? undefined : scopeNoteFor(assessment, issueKey),
  };
}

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

const BLOCKING_KINDS: ReadonlySet<Finding['kind']> = new Set(['open_blocker', 'open_dependency']);
const PR_STATUSES: ReadonlySet<string> = new Set(['OPEN', 'DRAFT', 'MERGED', 'DECLINED', 'UNKNOWN']);

/*
 * Evidence lists can be trimmed for storage, but findings never are. These
 * rebuild the open items a finding describes, so an issue view never shows
 * "no blocking links" next to a blocker finding for the same work item.
 */
function dependencyFromFinding(f: Finding, blockedKey: string, fetchedAt: string): DependencyEvidence | undefined {
  const blocker = f.entities[0];
  if (!blocker) return undefined;
  const blocks = f.kind === 'open_blocker';
  return {
    kind: blocks ? 'blocks' : 'depends-on',
    blockerKey: blocker.key,
    blockerSummary: blocker.label,
    blockerStatus: blocker.status ?? 'Open',
    blockerStatusCategory: 'indeterminate',
    blockerAssigneeName: f.owner,
    blockerUrl: blocker.url,
    blockedKey,
    linkType: blocks ? 'Blocks' : 'Depends',
    provenance: f.sources[0] ?? { source: 'jira', fetchedAt },
  };
}

function pullRequestFromFinding(f: Finding, fetchedAt: string): PullRequestEvidence | undefined {
  const pr = f.entities[0];
  if (!pr) return undefined;
  return {
    id: pr.key,
    title: pr.label,
    status: pr.status && PR_STATUSES.has(pr.status) ? (pr.status as PullRequestEvidence['status']) : 'OPEN',
    url: pr.url,
    issueKeys: f.relatedIssueKeys,
    provenance: f.sources[0] ?? { source: 'teamwork-graph', fetchedAt },
  };
}

function vulnerabilityFromFinding(f: Finding, fetchedAt: string): VulnerabilityEvidence | undefined {
  const v = f.entities[0];
  if (!v) return undefined;
  return {
    id: v.key,
    identifier: v.key,
    title: v.label,
    severity: f.severity === 'info' ? 'low' : f.severity,
    status: v.status === 'UNKNOWN' ? 'UNKNOWN' : 'OPEN',
    issueKeys: f.relatedIssueKeys,
    componentNames: f.entities.filter((e) => e.type === 'component').map((e) => e.key),
    url: v.url,
    provenance: f.sources[0] ?? { source: 'teamwork-graph', fetchedAt },
  };
}

const defined = <T>(value: T | undefined): value is T => value !== undefined;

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
  const at = assessment.assessedAt;
  const openBlockers = assessment.findings.filter((f) => BLOCKING_KINDS.has(f.kind) && f.entities[0]);

  const listedBlockedBy = e.dependencies.filter((d) => d.blockedKey === issueKey);
  const blockedBy = [
    ...listedBlockedBy,
    ...openBlockers
      .filter((f) => f.entities[0]?.key !== issueKey && f.relatedIssueKeys.includes(issueKey))
      .filter((f) => !listedBlockedBy.some((d) => d.blockerKey === f.entities[0]?.key))
      .map((f) => dependencyFromFinding(f, issueKey, at))
      .filter(defined),
  ];
  const listedBlocks = e.dependencies.filter((d) => d.blockerKey === issueKey);
  const blocks = [
    ...listedBlocks,
    ...openBlockers
      .filter((f) => f.entities[0]?.key === issueKey)
      .flatMap((f) => f.relatedIssueKeys.filter((k) => k !== issueKey && !listedBlocks.some((d) => d.blockedKey === k)).map((k) => dependencyFromFinding(f, k, at)))
      .filter(defined),
  ];
  const listedPullRequests = e.pullRequests.filter((p) => p.issueKeys.includes(issueKey));
  const pullRequests = [
    ...listedPullRequests,
    ...assessment.findings
      .filter((f) => f.kind === 'open_pull_request' && f.relatedIssueKeys.includes(issueKey))
      .filter((f) => !listedPullRequests.some((p) => p.id === f.entities[0]?.key))
      .map((f) => pullRequestFromFinding(f, at))
      .filter(defined),
  ];
  const listedVulnerabilities = e.vulnerabilities.filter(
    (v) => v.issueKeys.includes(issueKey) || v.componentNames.some((c) => componentNames.has(c.toLowerCase())),
  );
  const vulnerabilities = [
    ...listedVulnerabilities,
    ...assessment.findings
      .filter((f) => f.kind === 'open_vulnerability' && f.relatedIssueKeys.includes(issueKey))
      .filter((f) => !listedVulnerabilities.some((v) => (v.identifier ?? v.id).toLowerCase() === f.entities[0]?.key.toLowerCase()))
      .map((f) => vulnerabilityFromFinding(f, at))
      .filter(defined),
  ];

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
    blockedBy,
    blocks,
    components: e.components.filter(
      (c) => c.issueKeys.includes(issueKey) || componentNames.has(c.name.toLowerCase()),
    ),
    pullRequests,
    deployments: e.deployments.filter((d) => d.issueKeys.includes(issueKey)),
    builds: e.builds.filter((b) => b.issueKeys.includes(issueKey)),
    vulnerabilities,
    inAssessedScope,
    scopeNote: inAssessedScope ? undefined : scopeNoteFor(assessment, issueKey),
  };
}

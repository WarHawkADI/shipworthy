import type { DataSourceMode, EvidenceSource, Provenance, StatusCategory } from './common';
import type { EntityType, FindingKind } from './finding';
import type { ReleaseSummary } from './release';

/** Categories of engineering context gathered for a release. */
export type EvidenceCategory =
  | 'issues'
  | 'dependencies'
  | 'pullRequests'
  | 'builds'
  | 'deployments'
  | 'vulnerabilities'
  | 'components'
  | 'documentation';

export const EVIDENCE_CATEGORIES: readonly EvidenceCategory[] = [
  'issues',
  'dependencies',
  'pullRequests',
  'builds',
  'deployments',
  'vulnerabilities',
  'components',
  'documentation',
];

/**
 * Outcome of querying a source for one evidence category.
 *
 * `empty` means the query succeeded but nothing was linked to the release.
 * Absence of linked data is NOT proof of safety and is scored accordingly.
 */
export type CoverageState =
  | 'complete'
  | 'empty'
  | 'partial'
  | 'unavailable'
  | 'not_configured'
  | 'error';

export interface CategoryCoverage {
  category: EvidenceCategory;
  state: CoverageState;
  itemCount: number;
  sources: EvidenceSource[];
  fetchedAt?: string;
  message?: string;
  /** Most recent timestamp seen in the evidence itself (e.g. last deployment). */
  latestSignalAt?: string;
  /** Set by the engine: the scoring policy marks this source as optional. */
  optional?: boolean;
  /** Set by the engine: an optional source that is not configured or has nothing linked, so the gap does not lower coverage or confidence. */
  waived?: boolean;
}

export interface IssueEvidence {
  key: string;
  /** Numeric Jira issue id (used to build Teamwork Graph ARIs). */
  id?: string;
  summary: string;
  status: string;
  statusCategory: StatusCategory;
  priority?: string;
  issueType?: string;
  assigneeName?: string;
  components: string[];
  updated?: string;
  url?: string;
  provenance: Provenance;
}

export type DependencyKind = 'blocks' | 'depends-on';

/** A directed dependency: `blockerKey` must be finished before `blockedKey`. */
export interface DependencyEvidence {
  kind: DependencyKind;
  blockerKey: string;
  blockerSummary: string;
  blockerStatus: string;
  blockerStatusCategory: StatusCategory;
  blockerAssigneeName?: string;
  blockerUrl?: string;
  blockedKey: string;
  linkType: string;
  provenance: Provenance;
}

export type PullRequestStatus = 'OPEN' | 'DRAFT' | 'MERGED' | 'DECLINED' | 'UNKNOWN';

export interface PullRequestEvidence {
  id: string;
  title: string;
  status: PullRequestStatus;
  repository?: string;
  /** Tool that supplied the record, e.g. the connected source control provider. */
  provider?: string;
  author?: string;
  url?: string;
  issueKeys: string[];
  lastUpdated?: string;
  provenance: Provenance;
}

export type PipelineState =
  | 'SUCCESSFUL'
  | 'FAILED'
  | 'ROLLED_BACK'
  | 'IN_PROGRESS'
  | 'PENDING'
  | 'CANCELLED'
  | 'UNKNOWN';

export type EnvironmentType = 'production' | 'staging' | 'testing' | 'development' | 'unmapped';

export interface DeploymentEvidence {
  id: string;
  name: string;
  /** Pipeline identity used to find the latest run per pipeline and environment. */
  pipeline?: string;
  environment: string;
  environmentType: EnvironmentType;
  state: PipelineState;
  provider?: string;
  issueKeys: string[];
  lastUpdated?: string;
  url?: string;
  provenance: Provenance;
}

export interface BuildEvidence {
  id: string;
  name: string;
  /** Pipeline identity used to find the latest run per pipeline. */
  pipeline?: string;
  state: PipelineState;
  provider?: string;
  issueKeys: string[];
  lastUpdated?: string;
  url?: string;
  provenance: Provenance;
}

export type VulnerabilitySeverity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
export type VulnerabilityStatus = 'OPEN' | 'CLOSED' | 'IGNORED' | 'UNKNOWN';

export interface VulnerabilityEvidence {
  id: string;
  /** Public identifier such as a CVE id, used for de-duplication. */
  identifier?: string;
  title: string;
  severity: VulnerabilitySeverity;
  status: VulnerabilityStatus;
  issueKeys: string[];
  componentNames: string[];
  provider?: string;
  url?: string;
  introducedAt?: string;
  provenance: Provenance;
}

export type ComponentHealth = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export interface ComponentEvidence {
  id: string;
  name: string;
  ownerName?: string;
  ownerId?: string;
  /** True when the owner could not be read from any source, so no ownership finding is raised. */
  ownerUnknown?: boolean;
  health: ComponentHealth;
  healthDetail?: string;
  /** Normalised 0-100 health or scorecard score when the source provides one. */
  healthScore?: number;
  url?: string;
  /** Release issues touching this component. */
  issueKeys: string[];
  provenance: Provenance;
}

export type DocumentKind = 'runbook' | 'release-notes' | 'design' | 'other';

export interface DocumentEvidence {
  id: string;
  title: string;
  kind: DocumentKind;
  /** Component names the document covers. Empty = release-level document. */
  componentNames: string[];
  lastUpdated?: string;
  url?: string;
  space?: string;
  provenance: Provenance;
}

/**
 * Demo-only: lets the demo provider advertise a reversible "simulated fix" for
 * an entity. The engine attaches it to the matching finding. Live providers
 * never set this.
 */
export interface RemediationHint {
  /** Restrict the hint to one finding kind when an entity has several findings. */
  findingKind?: FindingKind;
  entityType: EntityType;
  entityKey: string;
  patchId: string;
  label: string;
}

/** Everything the engine needs to assess one release. Produced by context providers. */
export interface ReleaseContext {
  release: ReleaseSummary;
  mode: DataSourceMode;
  collectedAt: string;
  issues: IssueEvidence[];
  dependencies: DependencyEvidence[];
  pullRequests: PullRequestEvidence[];
  builds: BuildEvidence[];
  deployments: DeploymentEvidence[];
  vulnerabilities: VulnerabilityEvidence[];
  components: ComponentEvidence[];
  documents: DocumentEvidence[];
  coverage: CategoryCoverage[];
  /** Non-fatal problems encountered while collecting evidence. */
  warnings: string[];
  remediationHints?: RemediationHint[];
}

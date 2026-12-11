import type { AuditVerification, EvidentialBounds, OptimalRecourse, ReadinessCertificate } from '../models/analytics';
import type { AssessmentSummary, ProjectedOutcome, ReleaseAssessment } from '../models/assessment';
import type { DataSourceMode } from '../models/common';
import type { EvidenceCategory } from '../models/evidence';
import type { DecisionChannel, DecisionRecord, ReleaseDecisionValue } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import type { ReleaseSummary } from '../models/release';
import type { IssueRiskView } from '../core/issue-risk';
import type { DemoPatchInfo } from './demo-catalog';

/**
 * Request/response contracts shared by the backend resolvers and the Custom UI.
 * The UI imports these as types only.
 */

/** Identity of the user for one invocation; always taken from the Forge context, never from client input. */
export interface InvocationIdentity {
  accountId?: string;
  cloudId?: string;
  siteUrl?: string;
}

export interface Viewer {
  accountId?: string;
  displayName?: string;
}

export interface Capabilities {
  canRecordDecision: boolean;
  canEditSettings: boolean;
  /** Reason shown when decisions are disabled. */
  decisionHint?: string;
}

export interface BootstrapResponse {
  mode: DataSourceMode;
  projectKey?: string;
  projectName?: string;
  /** True when the app is running in the issue panel. */
  issueKey?: string;
  viewer: Viewer;
  capabilities: Capabilities;
  demo: { projectKey: string; projectName: string; appliedPatches: string[]; patches: DemoPatchInfo[] };
  policy: ScoringPolicy;
  settings: PublicSettings;
}

export interface PublicSettings {
  runbookLabel: string;
  decisionPermission: DecisionPermission;
  thresholds: ScoringPolicy['thresholds'];
  staleAfterDays: number;
  minCoveragePercent: number;
  minConfidenceForGo: number;
  /** Evidence sources the team does not rely on; their absence does not lower coverage or confidence. */
  optionalEvidence: EvidenceCategory[];
}

export type DecisionPermission = 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS';

export interface DecisionDigest {
  decision: ReleaseDecisionValue;
  decidedAt: string;
  actorName?: string;
  overridesRecommendation: boolean;
}

export interface ReleaseListItem {
  release: ReleaseSummary;
  latest?: AssessmentSummary & { stale: boolean; ageMinutes: number };
  latestDecision?: DecisionDigest;
}

export interface ReleaseListResponse {
  mode: DataSourceMode;
  projectKey: string;
  projectName?: string;
  releases: ReleaseListItem[];
  generatedAt: string;
}

export interface AssessmentResponse {
  assessment: ReleaseAssessment;
  /** Earlier assessments, oldest first (for the trend sparkline). */
  history: AssessmentSummary[];
  decisions: DecisionRecord[];
  /** Live RFC 9162 Merkle + hash-chain integrity verification of `decisions`. */
  auditVerification: AuditVerification;
  fromCache: boolean;
  /** The policy this assessment was scored or refreshed with. Browser projections must use it, not the policy loaded at startup. */
  policy: ScoringPolicy;
}

export interface OptimizePlanResponse {
  mode: DataSourceMode;
  release: ReleaseSummary;
  assessmentId: string;
  assessedAt: string;
  current: ProjectedOutcome;
  evidential: EvidentialBounds;
  recourse: OptimalRecourse;
}

export interface AuditTrailVerificationResponse {
  mode: DataSourceMode;
  release: ReleaseSummary;
  assessmentId?: string;
  certificate?: ReadinessCertificate;
  certificateDigest?: string;
  verification: AuditVerification;
  latestInclusionProof?: {
    leafIndex: number;
    treeSize: number;
    leafHash: string;
    proof: string[];
    verified: boolean;
  };
  latestConsistencyProof?: {
    firstSize: number;
    secondSize: number;
    firstRoot: string;
    secondRoot: string;
    proof: string[];
    verified: boolean;
  };
  decisions: DecisionRecord[];
}

export interface IssueRiskResponse {
  mode: DataSourceMode;
  issueKey: string;
  /** Releases (fix versions) the issue belongs to. */
  releases: ReleaseSummary[];
  selectedReleaseId?: string;
  view?: IssueRiskView;
  /** Set when no assessment exists yet for the selected release. */
  needsAssessment?: boolean;
}

export interface RecordDecisionRequest {
  mode: DataSourceMode;
  projectKey: string;
  releaseId: string;
  decision: ReleaseDecisionValue;
  justification: string;
  channel: DecisionChannel;
  /** If supplied, the decision is rejected unless it is about this exact assessment. */
  expectedAssessmentId?: string;
  /** If supplied, the decision is rejected unless the assessment's SLSA VSA SHA-256 digest matches. */
  expectedCertificateDigest?: string;
}

/** Deterministic what-if: the projected result if the referenced findings were resolved. */
export interface WhatIfResponse {
  mode: DataSourceMode;
  release: ReleaseSummary;
  assessmentId: string;
  assessedAt: string;
  current: ProjectedOutcome;
  projected: ProjectedOutcome & { headline: string };
  resolved: Array<{ reference: string; findings: Array<{ id: string; title: string; points: number; gating: boolean }> }>;
  /** References that matched no finding. */
  unmatched: string[];
}

export interface DemoStateResponse {
  appliedPatches: string[];
}

export interface ApiErrorBody {
  code: string;
  message: string;
  hint?: string;
}

/** Every resolver returns this envelope so errors render cleanly in the UI. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiErrorBody };

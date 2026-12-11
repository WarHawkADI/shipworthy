/**
 * Backend contracts, imported as types only so no server code is bundled into
 * the Custom UI (except the pure helpers re-exported from ./lib/shared).
 */
export type {
  ApiResult,
  AssessmentResponse,
  AuditTrailVerificationResponse,
  BootstrapResponse,
  Capabilities,
  DecisionDigest,
  DemoStateResponse,
  IssueRiskResponse,
  OptimizePlanResponse,
  PublicSettings,
  ReleaseListItem,
  ReleaseListResponse,
} from '../../../src/service/contracts';
export type {
  AuditVerification,
  EvidentialBounds,
  GameTheoreticAttribution,
  GraphBlastAnalysis,
  OptimalRecourse,
  ReadinessCertificate,
  RecoursePlan,
  ScopeTradeoffPlan,
} from '../../../src/models/analytics';
export type { DemoPatchInfo } from '../../../src/service/demo-catalog';
export type {
  AssessmentDelta,
  AssessmentSummary,
  CategoryScore,
  Confidence,
  ProjectedOutcome,
  Recommendation,
  ReadinessStatus,
  ReleaseAssessment,
  RiskLevel,
} from '../../../src/models/assessment';
export type { DataSourceMode, EvidenceSource, Provenance, Severity } from '../../../src/models/common';
export type { DecisionRecord, ReleaseDecisionValue } from '../../../src/models/decision';
export type {
  CategoryCoverage,
  ComponentEvidence,
  CoverageState,
  DependencyEvidence,
  DeploymentEvidence,
  DocumentEvidence,
  EvidenceCategory,
  IssueEvidence,
  PullRequestEvidence,
  VulnerabilityEvidence,
} from '../../../src/models/evidence';
export type { AffectedEntity, Finding, RiskCategory } from '../../../src/models/finding';
export type { ScoringPolicy } from '../../../src/models/policy';
export type { ReleaseSummary } from '../../../src/models/release';
export type { IssueRiskView, AttributedFinding } from '../../../src/core/issue-risk';

import type {
  EvidentialBounds,
  GameTheoreticAttribution,
  GraphBlastAnalysis,
  OptimalRecourse,
  ReadinessCertificate,
} from './analytics';
import type { DataSourceMode, Severity } from './common';
import type {
  BuildEvidence,
  CategoryCoverage,
  ComponentEvidence,
  DependencyEvidence,
  DeploymentEvidence,
  DocumentEvidence,
  IssueEvidence,
  PullRequestEvidence,
  VulnerabilityEvidence,
} from './evidence';
import type { Finding, RiskCategory } from './finding';
import type { ReleaseSummary } from './release';

export type RiskLevel = 'low' | 'moderate' | 'elevated' | 'high' | 'critical';

export type ReadinessStatus = 'GO' | 'GO_WITH_CONDITIONS' | 'NO_GO' | 'NEEDS_INVESTIGATION';

export interface CategoryScore {
  category: RiskCategory;
  label: string;
  weight: number;
  cap: number;
  rawPoints: number;
  cappedPoints: number;
  capApplied: boolean;
  findingCount: number;
}

export interface ScoreBreakdown {
  /** Sum of capped category points before the 0-100 clamp. */
  rawTotal: number;
  /** True when the 100-point ceiling was applied. */
  clamped: boolean;
  score: number;
  categories: CategoryScore[];
  severityMultipliers: Record<Severity, number>;
}

export interface ConfidenceFactor {
  id: string;
  label: string;
  /** 0..1 */
  value: number;
  detail: string;
}

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface Confidence {
  /** 0-100 */
  score: number;
  level: ConfidenceLevel;
  factors: ConfidenceFactor[];
}

export interface EvidenceCoverageSummary {
  /** Weighted share (0-100) of evidence sources that could be checked. */
  percent: number;
  categories: CategoryCoverage[];
}

export type FreshnessStatus = 'fresh' | 'aging' | 'stale';

export interface Freshness {
  evidenceCollectedAt: string;
  ageMinutes: number;
  status: FreshnessStatus;
}

export interface Readiness {
  status: ReadinessStatus;
  headline: string;
  reasons: string[];
}

export type Effort = 'low' | 'medium' | 'high';

/**
 * The result the engine projects if some findings were resolved. Evidence
 * coverage and confidence stay as they are today, so a release that lacks
 * evidence still needs investigation in the projection.
 */
export interface ProjectedOutcome {
  score: number;
  riskLevel: RiskLevel;
  status: ReadinessStatus;
  /** Release-blocking findings that would remain. */
  remainingGates: number;
}

export interface Recommendation {
  id: string;
  rank: number;
  title: string;
  action: string;
  rationale: string;
  category: RiskCategory;
  severity: Severity;
  findingFingerprints: string[];
  /** Exact score reduction if the linked findings were resolved (counterfactual re-score). */
  expectedScoreReduction: number;
  /** True if resolving this removes a policy gate that forces NO_GO. */
  clearsGate: boolean;
  effort: Effort;
  owner?: string;
  /** Projected result once this step and every earlier step are done (set for the first steps of the plan). */
  projectedAfter?: ProjectedOutcome;
}

export interface AssessmentStats {
  issueCount: number;
  doneIssueCount: number;
  openBlockers: number;
  openPullRequests: number;
  failedDeployments: number;
  openVulnerabilities: number;
  criticalVulnerabilities: number;
  componentCount: number;
  unhealthyComponents: number;
  unownedComponents: number;
  missingRunbooks: number;
  staleRunbooks: number;
  evidenceGaps: number;
}

export interface AssessmentEntities {
  issues: IssueEvidence[];
  dependencies: DependencyEvidence[];
  pullRequests: PullRequestEvidence[];
  builds: BuildEvidence[];
  deployments: DeploymentEvidence[];
  vulnerabilities: VulnerabilityEvidence[];
  components: ComponentEvidence[];
  documents: DocumentEvidence[];
}

/** Bumped when the stored shape changes; cached assessments with another version are treated as not cached. */
export const ASSESSMENT_SCHEMA_VERSION = 4;

export interface ReleaseAssessment {
  schemaVersion: typeof ASSESSMENT_SCHEMA_VERSION;
  assessmentId: string;
  engineVersion: string;
  policyVersion: string;
  /** Content version of non-policy inputs that determine which evidence is collected. */
  evidenceConfigVersion: string;
  mode: DataSourceMode;
  release: ReleaseSummary;
  assessedAt: string;
  score: number;
  riskLevel: RiskLevel;
  readiness: Readiness;
  confidence: Confidence;
  coverage: EvidenceCoverageSummary;
  freshness: Freshness;
  /** Sound monotone risk interval [R_min, R_max] and one-sided Subjective Logic opinion. */
  evidential: EvidentialBounds;
  /** Exact BigInt-DP Owen-Shapley finding/category attribution and work-item Shapley values. */
  attribution: GameTheoreticAttribution;
  /** Multi-hop graph blast-radius analysis: Tarjan SCC cycles, leaky Noisy-OR [L, U], chokepoints, bus factor. */
  graph: GraphBlastAnalysis;
  /** Exact Pareto-optimal actionable recourse and Picard-closed Fix-vs-Descope trade-offs. */
  recourse: OptimalRecourse;
  /** in-toto Statement v1 / SLSA VSA readiness attestation. */
  certificate: ReadinessCertificate;
  /** Canonical RFC 8785 JCS SHA-256 digest of `certificate`. */
  certificateDigest: string;
  /** Sorted by contribution (desc), then severity. */
  findings: Finding[];
  gatingFingerprints: string[];
  breakdown: ScoreBreakdown;
  recommendations: Recommendation[];
  stats: AssessmentStats;
  entities: AssessmentEntities;
  /** Items per evidence list before any trimming, so views can tell a short list from a trimmed one. */
  entityCounts: Record<keyof AssessmentEntities, number>;
  /** Every work item key in the assessed scope, sorted. Never trimmed for storage. */
  scopeIssueKeys: string[];
  /** Every component name the rules evaluated, sorted. Never trimmed for storage. */
  scopeComponentNames: string[];
  warnings: string[];
  /** Deterministic digest of the normalised evidence used for this assessment. */
  inputDigest: string;
  /** How this assessment differs from the previous one for the same release and viewer. */
  delta?: AssessmentDelta;
}

export interface DeltaItem {
  fingerprint: string;
  title: string;
  contribution: number;
}

export interface AssessmentDelta {
  previousAssessmentId: string;
  previousAssessedAt: string;
  previousScore: number;
  previousStatus: ReadinessStatus;
  scoreChange: number;
  resolved: DeltaItem[];
  introduced: DeltaItem[];
  changed: Array<DeltaItem & { previousContribution: number }>;
  explanation: string[];
}

/** Compact, privacy-conscious projection used in lists, decisions and agent output. */
export interface AssessmentSummary {
  assessmentId: string;
  assessedAt: string;
  /** Missing on summaries written by older app versions. */
  policyVersion?: string;
  /** Missing on summaries written before evidence-source configuration was versioned. */
  evidenceConfigVersion?: string;
  /** Cryptographic SHA-256 digest of the in-toto/SLSA VSA certificate. */
  certificateDigest?: string;
  mode: DataSourceMode;
  score: number;
  riskLevel: RiskLevel;
  status: ReadinessStatus;
  headline: string;
  reasons: string[];
  confidence: number;
  coveragePercent: number;
  blockerCount: number;
  findingCount: number;
  countsByCategory: Partial<Record<RiskCategory, number>>;
  countsBySeverity: Partial<Record<Severity, number>>;
}

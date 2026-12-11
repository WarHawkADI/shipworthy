import type { DataSourceMode } from './common';
import type { CoverageState, EvidenceCategory } from './evidence';
import type { RiskCategory } from './finding';
import type { Effort, ReadinessStatus } from './assessment';

/**
 * Sound evidential risk interval and Subjective Logic binomial opinion
 * grounded in Jøsang (2016), Denœux (2019), Bloomfield & Rushby (2024),
 * and CISA SSVC / BOD 26-04 / CVSS 4.0 ("unknown ≠ safe").
 */
export interface UncertaintyDriver {
  category: EvidenceCategory;
  label: string;
  state: CoverageState;
  /** Maximum points this unobserved/partial/stale source can widen the risk ceiling by. */
  ceilingContribution: number;
  detail: string;
}

export type IntervalDominance = 'CERTAIN_BLOCK' | 'CERTAIN_PASS' | 'INDETERMINATE';

export interface EvidentialBounds {
  /** Exact score from verified adverse findings only (excluding synthetic missing-evidence penalties). */
  verifiedFloor: number;
  /** Exact upper bound if unobserved, partial, unlinked or stale sources hid worst-case findings up to category caps. */
  plausibleCeiling: number;
  /** plausibleCeiling - verifiedFloor. Zero only when every evidence source is complete and fresh. */
  epistemicWidth: number;
  /** One-sided Subjective Logic opinion ω = (b, d, u) where b + d + u = 1 exactly. */
  opinion: {
    beliefUnsafe: number;
    disbeliefSafe: number;
    uncertainty: number;
  };
  dominance: IntervalDominance;
  uncertaintyDrivers: UncertaintyDriver[];
  summary: string;
}

/**
 * Exact cooperative game-theoretic attribution (Owen 1977; Shapley 1953;
 * Yamazaki & Matsui 2025) computed in BigInt DP with categories as a priori unions.
 */
export interface SaturationDivergence {
  fingerprint: string;
  title: string;
  proportional: number;
  owenShapley: number;
  delta: number;
}

export interface IssueShapleyEntry {
  issueKey: string;
  shapleyPoints: number;
  sharePercent: number;
  equalSplitPoints: number;
  delta: number;
}

export interface GameTheoreticAttribution {
  method: 'owen-categories-exact';
  /** Sum of all Owen-Shapley finding values; matches the exact unrounded score (efficiency axiom). */
  totalAttributed: number;
  /** Exact quotient-game Shapley value per non-empty risk category. */
  categoryShapley: Partial<Record<RiskCategory, number>>;
  /** Exact Owen-Shapley value per finding fingerprint. */
  findingOwen: Record<string, number>;
  /** Findings where naive proportional scaling diverges most from exact Owen-Shapley under caps/clamping. */
  saturationDivergences: SaturationDivergence[];
  issueAttribution: {
    exact: boolean;
    samples?: number;
    values: IssueShapleyEntry[];
  };
}

/**
 * Deterministic multi-hop graph blast-radius analysis (Tarjan 1972 SCC,
 * MacCormack/Baldwin propagation cost, leaky Noisy-OR [L, U] cascade bounds,
 * dominators/chokepoints, Hassan dispersion entropy, Avelino bus factor,
 * and Cataldo-Herbsleb cross-team diagnostic flags).
 */
export interface DependencyCycle {
  nodes: string[];
  witnessCycle: string[];
}

export interface PropagationPath {
  path: string[];
  /** Ordinal cascade prior along this single path (product of edge priors × source leak). */
  probability: number;
  sourceLabel: string;
  explanation: string;
}

export interface HazardShare {
  sourceKey: string;
  sourceType: 'blocker' | 'vulnerability' | 'deployment' | 'build' | 'pull-request' | 'component' | 'issue';
  label: string;
  sharePercent: number;
}

export interface GraphChokepoint {
  key: string;
  type: 'blocker' | 'component' | 'issue';
  label: string;
  /** Release work items whose path to the release passes through or is blocked by this node. */
  dominatedWorkItems: number;
  /** Total downstream nodes reachable from this node in the impact graph. */
  totalImpactReach: number;
  reason: string;
}

export interface GraphBlastAnalysis {
  nodeCount: number;
  edgeCount: number;
  /** Maximum blocking-chain hop depth reaching into this release (0 = none, 1 = direct, 2+ = transitive). */
  maxDependencyDepth: number;
  /** MacCormack/Baldwin propagation cost (0..1): density of the transitive closure matrix. */
  propagationCost: number;
  cycles: DependencyCycle[];
  cascadeRisk: {
    /** Single most-probable failure chain (log-free max-product Dijkstra lower bound, 0..1). */
    lowerBound: number;
    /** Leaky Noisy-OR topological upper bound under Harris-FKG positive association (0..1). */
    upperBound: number;
    /** Explicit disclaimer that edge/leak priors are ordinal policy weights, not empirical incident frequencies. */
    priorNote: string;
    topPaths: PropagationPath[];
    hazardShares: HazardShare[];
  };
  chokepoints: GraphChokepoint[];
  dispersion: {
    componentCount: number;
    /** Normalized Shannon entropy H / log2(k), quantized to 4 decimals (Hassan ICSE 2009). */
    shannonEntropy: number;
    /** Log-free Gini-Simpson dispersion 1 - sum(p_c^2). */
    giniSimpson: number;
    label: 'concentrated' | 'moderate' | 'scattered';
  };
  busFactor: {
    /** Minimum owners whose removal leaves >50% of active release items/blockers uncovered (Avelino et al. ICPC 2016). */
    value: number;
    atRisk: boolean;
    keyPeople: Array<{ name: string; coveredItems: number; sharePercent: number }>;
    note: string;
  };
  /** Diagnostic cross-project/cross-team blocking edges (Cataldo & Herbsleb 2013; diagnostic only per Mauerer et al. 2022). */
  coordinationFlags: Array<{
    blockerKey: string;
    blockedKey: string;
    blockerProject: string;
    blockedProject: string;
    blockerOwner?: string;
    blockedOwner?: string;
    reason: string;
  }>;
  /** Canonical SHA-256 digest prefix of the structural graph summary for attestation. */
  graphDigest: string;
}

/**
 * Exact monotone Pareto actionable recourse (Ustun 2019; Karimi 2021; Kothari et al. ICLR 2024;
 * Ignatiev & Marques-Silva CXp minimality) and Picard-closed release descoping optimizer (NRP).
 */
export interface RecoursePlan {
  id: string;
  label: string;
  steps: number;
  totalEffort: number;
  actionIds: string[];
  actionTitles: string[];
  findingFingerprints: string[];
  projectedScore: number;
  projectedStatus: ReadinessStatus;
  /** True iff removing any single step from this set fails to achieve the target verdict (CXp minimality). */
  irredundant: boolean;
  savesVsGreedy?: {
    stepsSaved: number;
    effortSaved: number;
  };
}

export interface RecourseTargetResult {
  target: 'GO_WITH_CONDITIONS' | 'GO';
  reachable: boolean;
  alreadyMet: boolean;
  /** Exact DP used when true; category-compressed exact DP when large. */
  exact: boolean;
  /** Formal preclusion reasons when even resolving every finding cannot reach the target (Kothari et al. ICLR 2024). */
  preclusionReasons: string[];
  paretoPlans: RecoursePlan[];
}

export interface ScopeTradeoffPlan {
  id: string;
  label: string;
  /** Dependency-closed set of work items moved out of this release. */
  descopedIssues: string[];
  /** Additional work items automatically included by Picard dependency closure. */
  closureAdded: string[];
  remainingIssueCount: number;
  remainingScore: number;
  remainingStatus: ReadinessStatus;
  remainingBlockers: number;
  remainingFixSteps: number;
  remainingFixEffort: number;
  remainingFixTitles: string[];
}

export interface OptimalRecourse {
  effortWeights: Record<Effort, number>;
  toGoWithConditions: RecourseTargetResult;
  toGo: RecourseTargetResult;
  scopeTradeoffs: ScopeTradeoffPlan[];
}

/**
 * in-toto Statement v1 with SLSA Verification Summary Attestation (VSA) predicate,
 * canonicalized via RFC 8785 JCS and digested with FIPS 180-4 SHA-256.
 */
export interface ReadinessCertificate {
  _type: 'https://in-toto.io/Statement/v1';
  subject: Array<{
    name: string;
    digest: { sha256: string };
  }>;
  predicateType: 'https://slsa.dev/verification_summary/v1';
  predicate: {
    verifier: {
      id: string;
      version: Record<string, string>;
    };
    timeVerified: string;
    policy: {
      uri: string;
      digest: { sha256: string };
    };
    verificationResult: 'PASSED' | 'FAILED' | 'INDETERMINATE';
    releaseGatekeeper: {
      assessmentId: string;
      mode: DataSourceMode;
      readinessStatus: ReadinessStatus;
      riskScore: number;
      riskInterval: [number, number];
      confidencePercent: number;
      coveragePercent: number;
      gatingCount: number;
      graphDigest: string;
      recourseReachableToGo: boolean;
    };
  };
}

export interface AuditVerification {
  valid: boolean;
  checkedCount: number;
  legacyUnchainedCount: number;
  merkleRoot: string;
  checkpoint: string;
  violations: string[];
  trustModelNote: string;
}

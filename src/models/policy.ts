import type { Severity } from './common';
import type { RiskLevel } from './assessment';
import type { CoverageState, EvidenceCategory } from './evidence';
import type { RiskCategory } from './finding';

export interface CategoryPolicy {
  label: string;
  /** Points awarded for a single critical finding in this category. */
  weight: number;
  /** Maximum points this category can contribute. */
  cap: number;
}

export interface GateRule {
  category: RiskCategory;
  /** Findings at or above this severity force a NO_GO. */
  minSeverity: Severity;
}

export interface ScoringPolicy {
  version: string;
  severityMultipliers: Record<Severity, number>;
  categories: Record<RiskCategory, CategoryPolicy>;
  /** Lower bounds (inclusive) for each risk level, evaluated against the 0-100 score. */
  riskLevels: Record<RiskLevel, number>;
  thresholds: {
    /** Scores at or above this value require conditions to be met before GO. */
    conditionalGo: number;
    /** Scores at or above this value are NO_GO. */
    noGo: number;
  };
  gates: GateRule[];
  evidence: {
    /** Weight of each evidence category in coverage and confidence (sums to 100). */
    categoryWeights: Record<EvidenceCategory, number>;
    /** Credit given to each coverage state when computing coverage (source reachability). */
    coverageCredit: Record<CoverageState, number>;
    /** Credit for `empty` results when computing confidence. Absence is not proof of safety. */
    emptyConfidenceCredit: Record<EvidenceCategory, number>;
    /** Categories that must be at least `empty`/`complete` for any GO verdict. */
    requiredCategories: EvidenceCategory[];
    /**
     * Sources the team does not rely on (admin policy). When such a source is not
     * configured or has nothing linked, that gap does not lower coverage or
     * confidence. Anything it does report is still scored, and errors, timeouts
     * and partial results still count. Required categories can never be optional.
     */
    optionalCategories: EvidenceCategory[];
    minCoveragePercent: number;
    minConfidenceForGo: number;
  };
  freshness: {
    /** Evidence younger than this is fresh (factor 1.0). */
    freshMinutes: number;
    /** Evidence younger than this is aging. Older is stale. */
    agingMinutes: number;
    agingFactor: number;
    staleFactor: number;
    /** Evidence older than this receives the floor factor. */
    expiredMinutes: number;
    expiredFactor: number;
  };
  documentation: {
    staleAfterDays: number;
  };
  scope: {
    /** Days before the release date at which unfinished work becomes high severity. */
    imminentReleaseDays: number;
    /** Share of unfinished issues above which severity is raised to medium. */
    unfinishedRatioMedium: number;
  };
  blockerPriorities: string[];
}

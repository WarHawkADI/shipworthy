import type { Confidence, EvidenceCoverageSummary, Readiness, RiskLevel } from '../models/assessment';
import type { CoverageState } from '../models/evidence';
import type { Finding } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { plural } from '../utils/text';
import { EVIDENCE_LABELS } from './findings';
import { severityRank } from './policy';

export interface ReadinessInput {
  findings: Finding[];
  score: number;
  riskLevel: RiskLevel;
  confidence: Confidence;
  coverage: EvidenceCoverageSummary;
  issueCount: number;
  policy: ScoringPolicy;
}

const CHECKED_STATES: ReadonlySet<CoverageState> = new Set(['complete', 'empty']);

const LEVEL_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  elevated: 'Elevated',
  high: 'High',
  critical: 'Critical',
};

/**
 * Readiness rules, evaluated in order:
 *  1. NO_GO when any gating finding exists or the score reaches the No-Go threshold.
 *  2. NEEDS_INVESTIGATION when evidence is insufficient - even if the score is low,
 *     because missing data is never treated as proof of safety.
 *  3. GO_WITH_CONDITIONS when the score reaches the conditional threshold or any
 *     high-severity finding remains.
 *  4. GO otherwise.
 */
export function determineReadiness(input: ReadinessInput): Readiness {
  const { findings, score, riskLevel, confidence, coverage, issueCount, policy } = input;

  const gating = findings.filter((f) => f.gating);
  if (gating.length > 0) {
    return {
      status: 'NO_GO',
      headline: `No-Go: ${plural(gating.length, 'release-blocking risk')} must be resolved first`,
      reasons: gating.map((f) => f.title),
    };
  }
  if (score >= policy.thresholds.noGo) {
    const top = [...findings].sort((a, b) => b.contribution - a.contribution).slice(0, 3);
    return {
      status: 'NO_GO',
      headline: `No-Go: risk score ${score} is at or above the No-Go threshold of ${policy.thresholds.noGo}`,
      reasons: top.map((f) => f.title),
    };
  }

  const investigation: string[] = [];
  if (issueCount === 0) investigation.push('No work items are assigned to this release.');
  for (const category of policy.evidence.requiredCategories) {
    const c = coverage.categories.find((x) => x.category === category);
    if (!c || !CHECKED_STATES.has(c.state)) {
      investigation.push(`Required evidence is not fully available: ${EVIDENCE_LABELS[category]} (${c?.state ?? 'unavailable'}).`);
    }
  }
  if (coverage.percent < policy.evidence.minCoveragePercent) {
    investigation.push(
      `Only ${coverage.percent}% of evidence sources could be checked (minimum ${policy.evidence.minCoveragePercent}%).`,
    );
  }
  if (confidence.score < policy.evidence.minConfidenceForGo) {
    investigation.push(
      `Confidence is ${confidence.score}%, below the ${policy.evidence.minConfidenceForGo}% required for a Go recommendation.`,
    );
  }
  if (investigation.length > 0) {
    return {
      status: 'NEEDS_INVESTIGATION',
      headline: 'Needs investigation: not enough verified evidence to recommend Go',
      reasons: investigation,
    };
  }

  const serious = findings.filter((f) => severityRank(f.severity) <= severityRank('high'));
  if (serious.length > 0 || score >= policy.thresholds.conditionalGo) {
    return {
      status: 'GO_WITH_CONDITIONS',
      headline:
        serious.length > 0
          ? `Go with conditions: resolve ${plural(serious.length, 'high-severity risk')} before deploying`
          : `Go with conditions: ${LEVEL_LABEL[riskLevel]} risk (${score}) requires release-owner sign-off`,
      reasons: serious.length > 0 ? serious.map((f) => f.title) : findings.slice(0, 3).map((f) => f.title),
    };
  }

  const minor = findings.filter((f) => f.severity !== 'info');
  return {
    status: 'GO',
    headline: `Go: no release-blocking risks found (risk ${score}, ${confidence.score}% confidence)`,
    reasons:
      minor.length > 0
        ? [`${plural(minor.length, 'minor finding')} ${minor.length === 1 ? 'remains; review it' : 'remain; review them'} after release.`]
        : ['All readiness checks passed with verified evidence.'],
  };
}

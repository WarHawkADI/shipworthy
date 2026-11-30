import type { Confidence, EvidenceCoverageSummary, ProjectedOutcome, Recommendation, ReleaseAssessment } from '../models/assessment';
import type { Finding } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { riskLevelFor } from './policy';
import { determineReadiness } from './readiness';
import { scoreFindings } from './scoring';

/** Plan steps that get a cumulative projection; later steps rarely change the verdict. */
const PROJECTED_STEPS = 30;

export interface ProjectionInput {
  findings: Finding[];
  confidence: Confidence;
  coverage: EvidenceCoverageSummary;
  issueCount: number;
}

export function projectionInput(assessment: ReleaseAssessment): ProjectionInput {
  return {
    findings: assessment.findings,
    confidence: assessment.confidence,
    coverage: assessment.coverage,
    issueCount: assessment.stats.issueCount,
  };
}

/**
 * Re-score the release as if the given findings were resolved, using the same
 * scoring and readiness rules as a real assessment. Evidence coverage and
 * confidence stay as they are today.
 */
export function projectOutcome(
  input: ProjectionInput,
  resolved: ReadonlySet<string>,
  policy: ScoringPolicy,
): ProjectedOutcome & { headline: string } {
  const { findings, breakdown } = scoreFindings(
    input.findings.filter((f) => !resolved.has(f.fingerprint)),
    policy,
  );
  const score = breakdown.score;
  const riskLevel = riskLevelFor(score, policy);
  const readiness = determineReadiness({
    findings,
    score,
    riskLevel,
    confidence: input.confidence,
    coverage: input.coverage,
    issueCount: input.issueCount,
    policy,
  });
  return { score, riskLevel, status: readiness.status, headline: readiness.headline, remainingGates: findings.filter((f) => f.gating).length };
}

/**
 * Annotate the remediation plan with the outcome after each step, assuming that
 * step and all earlier ones are done. Caps make the sum of individual
 * reductions wrong, so every step is re-scored from scratch.
 */
export function withRemediationPath(recommendations: Recommendation[], input: ProjectionInput, policy: ScoringPolicy): Recommendation[] {
  const resolved = new Set<string>();
  return recommendations.map((recommendation, index) => {
    for (const fingerprint of recommendation.findingFingerprints) resolved.add(fingerprint);
    if (index >= PROJECTED_STEPS) return { ...recommendation, projectedAfter: undefined };
    const { headline: _headline, ...outcome } = projectOutcome(input, resolved, policy);
    return { ...recommendation, projectedAfter: outcome };
  });
}

export interface FindingMatch {
  reference: string;
  findings: Finding[];
}

/**
 * Resolve user or model references to findings: a finding id (fingerprint), a
 * remediation step id, or the key of the entity a finding is about (its primary
 * entity: the blocking work item, vulnerability, component or document). A
 * component name therefore selects the findings about that component itself,
 * such as its health or ownership.
 */
export function matchFindings(findings: Finding[], references: string[]): { matches: FindingMatch[]; unmatched: string[] } {
  const matches: FindingMatch[] = [];
  const unmatched: string[] = [];
  for (const raw of references) {
    const reference = raw.trim();
    if (!reference) continue;
    const wanted = reference.toLowerCase().replace(/^rec-/, '');
    const exact = findings.filter((f) => f.fingerprint.toLowerCase() === wanted);
    const matched = exact.length > 0 ? exact : findings.filter((f) => f.entities[0]?.key.toLowerCase() === wanted);
    if (matched.length > 0) matches.push({ reference, findings: matched });
    else unmatched.push(reference);
  }
  return { matches, unmatched };
}

/** Number of plan steps after which the projected verdict first reaches `target` or better, if it does. */
export function stepsToReach(recommendations: Recommendation[], target: 'GO' | 'GO_WITH_CONDITIONS'): number | undefined {
  const accepted = target === 'GO' ? ['GO'] : ['GO', 'GO_WITH_CONDITIONS'];
  const index = recommendations.findIndex((r) => r.projectedAfter && accepted.includes(r.projectedAfter.status));
  return index >= 0 ? index + 1 : undefined;
}

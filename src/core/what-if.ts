import type {
  Confidence,
  EvidenceCoverageSummary,
  ProjectedOutcome,
  ReadinessStatus,
  Recommendation,
  ReleaseAssessment,
} from '../models/assessment';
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
): ProjectedOutcome & { headline: string; reasons: string[] } {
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
  return {
    score,
    riskLevel,
    status: readiness.status,
    headline: readiness.headline,
    reasons: readiness.reasons,
    remainingGates: findings.filter((f) => f.gating).length,
  };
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
    const { headline: _headline, reasons: _reasons, ...outcome } = projectOutcome(input, resolved, policy);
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
  const byFingerprint = (id: string) => findings.filter((f) => f.fingerprint.toLowerCase() === id);
  for (const raw of references) {
    const reference = raw.trim();
    if (!reference) continue;
    const wanted = reference.toLowerCase();
    // The raw reference wins, so keys such as REC-12 or a component named rec-engine are never rewritten.
    let matched = byFingerprint(wanted);
    if (matched.length === 0) matched = findings.filter((f) => f.entities[0]?.key.toLowerCase() === wanted);
    if (matched.length === 0 && wanted.startsWith('rec-')) matched = byFingerprint(wanted.slice('rec-'.length));
    if (matched.length > 0) matches.push({ reference, findings: matched });
    else unmatched.push(reference);
  }
  return { matches, unmatched };
}

export interface PathToGo {
  /** Plan steps, in order, until the projected verdict is Go with conditions or better (0 = already there; null = not reached). */
  stepsToGoWithConditions: number | null;
  /** Plan steps, in order, until the projected verdict is Go (0 = already Go; null = not reached). */
  stepsToGo: number | null;
  /** When fixing every finding still needs investigation: the evidence gaps that block a Go. */
  evidenceGaps: string[];
  /** Projected outcome per step (stored projections are reused; later steps are computed here). */
  steps: ProjectedOutcome[];
}

/**
 * Walk the whole remediation plan with cumulative projections to find how many
 * steps reach each verdict. Stored per-step projections are reused; steps past
 * them are re-scored here, so the answer never depends on the projection limit.
 */
export function computePathToGo(
  input: ProjectionInput,
  recommendations: Recommendation[],
  status: ReadinessStatus,
  policy: ScoringPolicy,
): PathToGo {
  let conditional: number | null = status === 'GO' || status === 'GO_WITH_CONDITIONS' ? 0 : null;
  let go: number | null = status === 'GO' ? 0 : null;
  const resolved = new Set<string>();
  const steps: ProjectedOutcome[] = [];
  for (const [index, recommendation] of recommendations.entries()) {
    for (const fingerprint of recommendation.findingFingerprints) resolved.add(fingerprint);
    if (go !== null) break;
    const outcome = recommendation.projectedAfter ?? projectOutcome(input, resolved, policy);
    steps.push({ score: outcome.score, riskLevel: outcome.riskLevel, status: outcome.status, remainingGates: outcome.remainingGates });
    if (conditional === null && (outcome.status === 'GO' || outcome.status === 'GO_WITH_CONDITIONS')) conditional = index + 1;
    if (outcome.status === 'GO') go = index + 1;
  }
  let evidenceGaps: string[] = [];
  if (go === null) {
    const allFixed = projectOutcome(input, new Set(input.findings.map((f) => f.fingerprint)), policy);
    if (allFixed.status === 'NEEDS_INVESTIGATION') evidenceGaps = allFixed.reasons;
  }
  return { stepsToGoWithConditions: conditional, stepsToGo: go, evidenceGaps, steps };
}

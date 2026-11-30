import type { Confidence, ConfidenceLevel, EvidenceCoverageSummary, Freshness } from '../models/assessment';
import type { CategoryCoverage, CoverageState, EvidenceCategory } from '../models/evidence';
import { EVIDENCE_CATEGORIES } from '../models/evidence';
import type { ScoringPolicy } from '../models/policy';
import { describeAge, minutesBetween, parseDate } from '../utils/time';
import { round2 } from '../utils/text';

const SUCCESS_STATES: ReadonlySet<CoverageState> = new Set(['complete', 'empty', 'partial']);

function coverageFor(coverage: CategoryCoverage[], category: EvidenceCategory): CategoryCoverage {
  return (
    coverage.find((c) => c.category === category) ?? {
      category,
      state: 'unavailable',
      itemCount: 0,
      sources: [],
    }
  );
}

/**
 * Evidence coverage = weighted share of evidence sources that could actually
 * be checked. It answers "did we manage to look?".
 */
export function computeCoverage(coverage: CategoryCoverage[], policy: ScoringPolicy): EvidenceCoverageSummary {
  let weighted = 0;
  let total = 0;
  const categories = EVIDENCE_CATEGORIES.map((category) => coverageFor(coverage, category));
  for (const c of categories) {
    const weight = policy.evidence.categoryWeights[c.category];
    total += weight;
    weighted += weight * policy.evidence.coverageCredit[c.state];
  }
  return { percent: total > 0 ? Math.round((weighted / total) * 100) : 0, categories };
}

export function computeFreshness(collectedAt: string, now: Date, policy: ScoringPolicy): Freshness {
  const collected = parseDate(collectedAt) ?? now;
  const ageMinutes = minutesBetween(collected, now);
  const status = ageMinutes <= policy.freshness.freshMinutes ? 'fresh' : ageMinutes <= policy.freshness.agingMinutes ? 'aging' : 'stale';
  return { evidenceCollectedAt: collected.toISOString(), ageMinutes, status };
}

export function freshnessFactor(ageMinutes: number, policy: ScoringPolicy): number {
  const f = policy.freshness;
  if (ageMinutes <= f.freshMinutes) return 1;
  if (ageMinutes <= f.agingMinutes) return f.agingFactor;
  if (ageMinutes <= f.expiredMinutes) return f.staleFactor;
  return f.expiredFactor;
}

function confidenceCredit(state: CoverageState, category: EvidenceCategory, policy: ScoringPolicy): number {
  switch (state) {
    case 'complete':
      return 1;
    case 'partial':
      return 0.5;
    case 'empty':
      return policy.evidence.emptyConfidenceCredit[category];
    default:
      return 0;
  }
}

export function confidenceLevel(score: number): ConfidenceLevel {
  if (score >= 80) return 'high';
  if (score >= 60) return 'medium';
  return 'low';
}

/**
 * Confidence = evidence strength x freshness.
 * Evidence strength discounts categories that returned nothing linked, because
 * the absence of data is never treated as proof of safety.
 */
export function computeConfidence(
  coverage: EvidenceCoverageSummary,
  freshness: Freshness,
  policy: ScoringPolicy,
): Confidence {
  let strength = 0;
  let total = 0;
  let verified = 0;
  let checked = 0;
  for (const c of coverage.categories) {
    const weight = policy.evidence.categoryWeights[c.category];
    total += weight;
    strength += weight * confidenceCredit(c.state, c.category, policy);
    if (c.state === 'complete') verified += 1;
    if (SUCCESS_STATES.has(c.state)) checked += 1;
  }
  const strengthRatio = total > 0 ? strength / total : 0;
  const fresh = freshnessFactor(freshness.ageMinutes, policy);
  const score = Math.round(strengthRatio * fresh * 100);
  const categoryCount = coverage.categories.length;
  return {
    score,
    level: confidenceLevel(score),
    factors: [
      {
        id: 'evidence-strength',
        label: 'Evidence strength',
        value: round2(strengthRatio),
        detail: `${verified} of ${categoryCount} evidence categories returned linked data; ${checked} of ${categoryCount} sources could be checked.`,
      },
      {
        id: 'freshness',
        label: 'Evidence freshness',
        value: fresh,
        detail: `Evidence was collected ${describeAge(freshness.ageMinutes)} ago (${freshness.status}).`,
      },
    ],
  };
}

import type { Confidence, ConfidenceLevel, EvidenceCoverageSummary, Freshness } from '../models/assessment';
import type { CategoryCoverage, CoverageState, EvidenceCategory } from '../models/evidence';
import { EVIDENCE_CATEGORIES } from '../models/evidence';
import type { ScoringPolicy } from '../models/policy';
import { describeAge, minutesBetween, parseDate } from '../utils/time';
import { plural, round2 } from '../utils/text';
import { isWaivedEvidence } from './policy';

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

/** Mark sources the policy treats as optional, and which of their gaps it waives. */
function annotate(c: CategoryCoverage, policy: ScoringPolicy): CategoryCoverage {
  const { optional: _optional, waived: _waived, ...rest } = c;
  if (!policy.evidence.optionalCategories.includes(c.category)) return rest;
  return { ...rest, optional: true, ...(isWaivedEvidence(c.category, c.state, policy) ? { waived: true } : {}) };
}

/**
 * Evidence coverage = weighted share of evidence sources that could actually
 * be checked. It answers "did we manage to look?". An optional source that is
 * not configured is left out rather than counted as unchecked; one that was
 * checked and had nothing linked already counts as checked.
 */
export function computeCoverage(coverage: CategoryCoverage[], policy: ScoringPolicy): EvidenceCoverageSummary {
  let weighted = 0;
  let total = 0;
  const categories = EVIDENCE_CATEGORIES.map((category) => annotate(coverageFor(coverage, category), policy));
  for (const c of categories) {
    if (c.waived && c.state === 'not_configured') continue;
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
 * the absence of data is never treated as proof of safety, unless the policy
 * marks that source as optional: then the gap is left out of the calculation.
 * Leaving a source out of a weighted average lowers it when the remaining
 * sources are weaker than that source's partial credit (for example when they
 * all failed), so the source is then counted as usual. Marking a source as
 * optional therefore never lowers confidence.
 */
export function computeConfidence(
  coverage: EvidenceCoverageSummary,
  freshness: Freshness,
  policy: ScoringPolicy,
): Confidence {
  // Every source, summed in the same order as without the policy, and the sources the policy counts.
  let allStrength = 0;
  let allTotal = 0;
  let strength = 0;
  let total = 0;
  let verified = 0;
  let checked = 0;
  let waived = 0;
  for (const c of coverage.categories) {
    if (c.state === 'complete') verified += 1;
    if (SUCCESS_STATES.has(c.state)) checked += 1;
    const weight = policy.evidence.categoryWeights[c.category];
    const credit = weight * confidenceCredit(c.state, c.category, policy);
    allTotal += weight;
    allStrength += credit;
    if (isWaivedEvidence(c.category, c.state, policy)) {
      waived += 1;
      continue;
    }
    total += weight;
    strength += credit;
  }
  const counted = total > 0 ? strength / total : 0;
  const everySource = allTotal > 0 ? allStrength / allTotal : 0;
  const leftOut = waived > 0 && counted >= everySource;
  const strengthRatio = Math.max(counted, everySource);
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
        detail:
          `${verified} of ${categoryCount} evidence categories returned linked data; ${checked} of ${categoryCount} sources could be checked.` +
          (leftOut ? ` ${plural(waived, 'optional source')} without linked data ${waived === 1 ? 'is' : 'are'} not counted (policy).` : ''),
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

import type { EvidentialBounds, IntervalDominance, UncertaintyDriver } from '../models/analytics';
import type { EvidenceCoverageSummary, Freshness } from '../models/assessment';
import type { CategoryCoverage, CoverageState, EvidenceCategory } from '../models/evidence';
import type { Finding, RiskCategory } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { round1, round2 } from '../utils/text';
import { freshnessFactor } from './confidence';
import { EVIDENCE_LABELS } from './findings';
import { severityRank } from './policy';
import { finalScore, pointsFor } from './scoring';

/**
 * Sound evidential risk intervals [R_min, R_max] and one-sided Subjective Logic
 * opinion ω = (b, d, u) where b + d + u = 1.
 *
 * Grounded in:
 *  - Jøsang (2016), Subjective Logic (binomial opinion & freshness decay to u)
 *  - Denœux (2019), IJAR 109 (interval dominance for belief-function decisions)
 *  - Bloomfield & Rushby (2024), Assurance 2.0 (residual epistemic doubt)
 *  - CISA SSVC / BOD 26-04 (2026) / FIRST CVSS 4.0 ("unknown ≠ safe")
 *
 * One-sided combination rule: verified adverse findings monotonically raise the
 * floor R_min; positive verified evidence lowers only the ceiling R_max for its
 * own coverage scope. Unlike Dempster normalization, passing checks in one
 * category can never dilute a verified critical risk in another.
 */

type OperationalCategory = Exclude<RiskCategory, 'missing_evidence'>;

interface SourceWeight {
  source: EvidenceCategory;
  share: number;
}

const OPERATIONAL_CATEGORIES: readonly OperationalCategory[] = [
  'blocking_dependency',
  'vulnerability',
  'failed_deployment',
  'unmerged_pull_request',
  'component_health',
  'incomplete_scope',
  'component_ownership',
  'missing_runbook',
  'stale_documentation',
];

/**
 * Exact mapping from each operational risk category to the evidence source(s)
 * whose unobserved/partial/stale state contributes epistemic ceiling headroom.
 */
const CATEGORY_SOURCES: Record<OperationalCategory, readonly SourceWeight[]> = {
  blocking_dependency: [{ source: 'dependencies', share: 1 }],
  vulnerability: [{ source: 'vulnerabilities', share: 1 }],
  failed_deployment: [
    { source: 'deployments', share: 2 / 3 },
    { source: 'builds', share: 1 / 3 },
  ],
  unmerged_pull_request: [{ source: 'pullRequests', share: 1 }],
  component_health: [{ source: 'components', share: 1 }],
  incomplete_scope: [{ source: 'issues', share: 1 }],
  component_ownership: [{ source: 'components', share: 1 }],
  missing_runbook: [{ source: 'documentation', share: 1 }],
  stale_documentation: [{ source: 'documentation', share: 1 }],
};

/**
 * Epistemic gap fraction g ∈ [0, 1] for one evidence source before freshness decay.
 * Complete = 0 (no unobserved gap); partial = 0.5; empty = 1 - emptyConfidenceCredit;
 * unavailable / not_configured / error = 1 (full policy cap remains plausible).
 */
export function sourceCoverageGap(state: CoverageState, category: EvidenceCategory, policy: ScoringPolicy): number {
  switch (state) {
    case 'complete':
      return 0;
    case 'partial':
      return 0.5;
    case 'empty':
      return Math.max(0, Math.min(1, 1 - policy.evidence.emptyConfidenceCredit[category]));
    default:
      return 1;
  }
}

/**
 * Apply monotonic freshness widening (Ismail & Jøsang 2002): aging evidence shifts
 * certainty into epistemic uncertainty, never into safety.
 */
export function effectiveSourceGap(
  state: CoverageState,
  category: EvidenceCategory,
  freshness: Freshness,
  policy: ScoringPolicy,
): number {
  const baseGap = sourceCoverageGap(state, category, policy);
  const fresh = freshnessFactor(freshness.ageMinutes, policy);
  return Math.max(0, Math.min(1, 1 - (1 - baseGap) * fresh));
}

function coverageByCategory(coverage: EvidenceCoverageSummary): Map<EvidenceCategory, CategoryCoverage> {
  return new Map(coverage.categories.map((c) => [c.category, c]));
}

function verifiedCategoryRaw(findings: Finding[], policy: ScoringPolicy): Map<OperationalCategory, number> {
  const map = new Map<OperationalCategory, number>();
  for (const cat of OPERATIONAL_CATEGORIES) map.set(cat, 0);
  for (const f of findings) {
    if (f.category === 'missing_evidence') continue;
    map.set(f.category, round2((map.get(f.category) ?? 0) + pointsFor(f, policy)));
  }
  return map;
}

function evaluateCeiling(
  verifiedRaw: Map<OperationalCategory, number>,
  sourceGaps: Map<EvidenceCategory, number>,
  policy: ScoringPolicy,
): number {
  const issuesGap = sourceGaps.get('issues') ?? 1;
  let total = 0;
  for (const cat of OPERATIONAL_CATEGORIES) {
    const cap = policy.categories[cat].cap;
    const raw = verifiedRaw.get(cat) ?? 0;
    let weightedGap = 0;
    for (const { source, share } of CATEGORY_SOURCES[cat]) {
      const gap = sourceGaps.get(source) ?? 1;
      // Dependencies are read from Jira issues: if issues are partially/un-read, dependencies inherit at least that gap.
      const bounded = source === 'dependencies' ? Math.max(gap, issuesGap) : gap;
      weightedGap += share * bounded;
    }
    const allowance = weightedGap * cap;
    total += Math.min(cap, raw + allowance);
  }
  return Math.min(100, round2(total));
}

function describeDriver(c: CategoryCoverage, freshness: Freshness, policy: ScoringPolicy): string {
  if (c.state === 'complete') {
    return `${EVIDENCE_LABELS[c.category]} evidence is ${freshness.status} (${freshness.ageMinutes} min old); staleness widens the risk ceiling until re-assessed.`;
  }
  if (c.state === 'empty') {
    const credit = Math.round(policy.evidence.emptyConfidenceCredit[c.category] * 100);
    return `Checked with nothing linked (${credit}% confidence credit; disconnected integrations or disabled scopes appear empty).`;
  }
  if (c.state === 'partial') {
    return c.message ?? 'Only partial coverage was collected; uninspected items remain a plausible risk.';
  }
  return c.message ?? `Source is ${c.state.replace(/_/g, ' ')}; full category cap remains plausible until verified.`;
}

export function computeEvidentialBounds(
  findings: Finding[],
  coverage: EvidenceCoverageSummary,
  freshness: Freshness,
  policy: ScoringPolicy,
): EvidentialBounds {
  const verifiedRaw = verifiedCategoryRaw(findings, policy);
  const covMap = coverageByCategory(coverage);
  const sourceGaps = new Map<EvidenceCategory, number>();
  for (const c of coverage.categories) {
    sourceGaps.set(c.category, effectiveSourceGap(c.state, c.category, freshness, policy));
  }

  let rawFloor = 0;
  for (const cat of OPERATIONAL_CATEGORIES) {
    rawFloor += Math.min(policy.categories[cat].cap, verifiedRaw.get(cat) ?? 0);
  }
  rawFloor = Math.min(100, round2(rawFloor));
  const rawCeiling = evaluateCeiling(verifiedRaw, sourceGaps, policy);

  const verifiedFloor = finalScore(rawFloor);
  const scoreFromFindings = finalScore(
    Math.min(
      100,
      round2(
        [...OPERATIONAL_CATEGORIES, 'missing_evidence' as const].reduce((acc, cat) => {
          const sum = findings
            .filter((f) => f.category === cat)
            .reduce((s, f) => round2(s + pointsFor(f, policy)), 0);
          return acc + Math.min(policy.categories[cat].cap, sum);
        }, 0),
      ),
    ),
  );
  // Guarantees verifiedFloor <= score <= plausibleCeiling even when an operational category is already at its cap.
  const plausibleCeiling = Math.min(100, Math.max(verifiedFloor, finalScore(rawCeiling), scoreFromFindings));
  const epistemicWidth = plausibleCeiling - verifiedFloor;

  // Subjective Logic opinion ω = (b, d, u) with exact b + d + u = 1.
  const beliefUnsafe = round2(verifiedFloor / 100);
  const uncertainty = round2(epistemicWidth / 100);
  const disbeliefSafe = round2(Math.max(0, 1 - beliefUnsafe - uncertainty));

  // Counterfactual epistemic attribution: how many points each source widens the ceiling
  // if it were verified completely and freshly (while holding other sources fixed).
  const drivers: UncertaintyDriver[] = [];
  for (const c of coverage.categories) {
    const gap = sourceGaps.get(c.category) ?? 1;
    if (gap <= 0) continue;
    const verifiedSource = new Map(sourceGaps);
    verifiedSource.set(c.category, 0);
    const narrowed = evaluateCeiling(verifiedRaw, verifiedSource, policy);
    const marginal = Math.max(0, round1(rawCeiling - narrowed));
    // Even if clamped at 100, compute standalone un-clamped headroom so drivers stay visible.
    let standaloneCap = 0;
    for (const cat of OPERATIONAL_CATEGORIES) {
      for (const { source, share } of CATEGORY_SOURCES[cat]) {
        if (source === c.category) {
          const cap = policy.categories[cat].cap;
          const room = Math.max(0, cap - (verifiedRaw.get(cat) ?? 0));
          standaloneCap += Math.min(room, gap * cap * share);
        }
      }
    }
    const contribution = marginal > 0 ? marginal : round1(standaloneCap);
    if (contribution > 0) {
      drivers.push({
        category: c.category,
        label: EVIDENCE_LABELS[c.category],
        state: c.state,
        ceilingContribution: contribution,
        detail: describeDriver(c, freshness, policy),
      });
    }
  }
  drivers.sort((a, b) => b.ceilingContribution - a.ceilingContribution || a.category.localeCompare(b.category));

  const hasGate = findings.some((f) => f.gating);
  const hasHigh = findings.some((f) => f.category !== 'missing_evidence' && severityRank(f.severity) <= severityRank('high'));
  const requiredUnchecked = policy.evidence.requiredCategories.some((cat) => {
    const state = covMap.get(cat)?.state;
    return state !== 'complete' && state !== 'empty';
  });

  let dominance: IntervalDominance;
  if (hasGate || verifiedFloor >= policy.thresholds.noGo) {
    dominance = 'CERTAIN_BLOCK';
  } else if (!requiredUnchecked && !hasHigh && plausibleCeiling < policy.thresholds.conditionalGo) {
    dominance = 'CERTAIN_PASS';
  } else {
    dominance = 'INDETERMINATE';
  }

  const summary =
    epistemicWidth === 0
      ? `Sound risk interval [${verifiedFloor}, ${plausibleCeiling}]: all evidence sources are verified and fresh (zero epistemic gap).`
      : `Sound risk interval [${verifiedFloor}, ${plausibleCeiling}] (±${epistemicWidth} pts epistemic uncertainty): verified risk floor is ${verifiedFloor}, while unobserved, unlinked or ageing evidence leaves a plausible ceiling of ${plausibleCeiling}.`;

  return {
    verifiedFloor,
    plausibleCeiling,
    epistemicWidth,
    opinion: { beliefUnsafe, disbeliefSafe, uncertainty },
    dominance,
    uncertaintyDrivers: drivers,
    summary,
  };
}

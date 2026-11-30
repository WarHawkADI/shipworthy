import type { Severity } from '../models/common';
import type { CategoryScore, ScoreBreakdown } from '../models/assessment';
import type { Finding, RiskCategory } from '../models/finding';
import { RISK_CATEGORIES } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { round2 } from '../utils/text';
import type { DraftFinding } from './findings';
import { isGating } from './policy';

type ScorableFinding = Pick<DraftFinding, 'category' | 'severity'>;

/** Raw points for one finding: category weight x severity multiplier. */
export function pointsFor(finding: ScorableFinding, policy: ScoringPolicy): number {
  return round2(policy.categories[finding.category].weight * policy.severityMultipliers[finding.severity]);
}

interface CategoryTotals {
  raw: number;
  capped: number;
  count: number;
}

function categoryTotals(findings: ScorableFinding[], policy: ScoringPolicy): Map<RiskCategory, CategoryTotals> {
  const totals = new Map<RiskCategory, CategoryTotals>();
  for (const category of RISK_CATEGORIES) totals.set(category, { raw: 0, capped: 0, count: 0 });
  for (const f of findings) {
    const t = totals.get(f.category);
    if (!t) continue;
    t.raw = round2(t.raw + pointsFor(f, policy));
    t.count += 1;
  }
  for (const category of RISK_CATEGORIES) {
    const t = totals.get(category);
    if (t) t.capped = Math.min(t.raw, policy.categories[category].cap);
  }
  return totals;
}

/**
 * Unrounded score for a set of findings. Used for counterfactual "what if this
 * were fixed" calculations so recommendation impacts are exact.
 */
export function rawScore(findings: ScorableFinding[], policy: ScoringPolicy): number {
  let total = 0;
  for (const t of categoryTotals(findings, policy).values()) total += t.capped;
  return Math.min(100, total);
}

export function finalScore(raw: number): number {
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Deterministic scoring:
 *  1. points = weight(category) x multiplier(severity)
 *  2. each category is capped at its policy cap
 *  3. the sum of capped categories is clamped to 100
 *  4. per-finding contribution = points scaled by the category cap ratio and the clamp ratio,
 *     so contributions always add up to the score (before rounding).
 */
export function scoreFindings(
  drafts: DraftFinding[],
  policy: ScoringPolicy,
): { findings: Finding[]; breakdown: ScoreBreakdown } {
  const totals = categoryTotals(drafts, policy);
  let rawTotal = 0;
  for (const t of totals.values()) rawTotal += t.capped;
  rawTotal = round2(rawTotal);
  const clampRatio = rawTotal > 100 ? 100 / rawTotal : 1;

  const findings: Finding[] = drafts.map((d) => {
    const points = pointsFor(d, policy);
    const t = totals.get(d.category);
    const capRatio = t && t.raw > 0 ? t.capped / t.raw : 0;
    return {
      ...d,
      points,
      contribution: round2(points * capRatio * clampRatio),
      gating: isGating(d.category, d.severity, policy.gates),
    };
  });

  const categories: CategoryScore[] = RISK_CATEGORIES.map((category) => {
    const t = totals.get(category) ?? { raw: 0, capped: 0, count: 0 };
    const p = policy.categories[category];
    return {
      category,
      label: p.label,
      weight: p.weight,
      cap: p.cap,
      rawPoints: round2(t.raw),
      cappedPoints: round2(t.capped),
      capApplied: t.raw > t.capped,
      findingCount: t.count,
    };
  });

  return {
    findings,
    breakdown: {
      rawTotal,
      clamped: rawTotal > 100,
      score: finalScore(rawTotal),
      categories,
      severityMultipliers: { ...policy.severityMultipliers } as Record<Severity, number>,
    },
  };
}

import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { computeIssueShapley, computeOwenShapley } from '../../src/core/shapley';
import { pointsFor, rawScore } from '../../src/core/scoring';
import type { Finding, RiskCategory } from '../../src/models/finding';
import type { ScoringPolicy } from '../../src/models/policy';
import { blocker, healthyContext, issue, NOW, pullRequest, vulnerability } from '../fixtures/context';

function makeFinding(id: string, category: RiskCategory, severity: Finding['severity'], relatedIssueKeys: string[] = ['REL-1']): Finding {
  return {
    fingerprint: id,
    kind: 'open_blocker',
    category,
    severity,
    title: id,
    discovered: id,
    whyItMatters: id,
    nextStep: id,
    entities: [],
    relatedIssueKeys,
    gating: false,
    points: 0,
    contribution: 0,
    sources: [],
  };
}

/** Independent permutation-consistent brute-force Owen value oracle for small n <= 8. */
function bruteForceOwen(findings: Finding[], policy: ScoringPolicy): Record<string, number> {
  const byCat = new Map<RiskCategory, Finding[]>();
  for (const f of findings) {
    if (pointsFor(f, policy) <= 0) continue;
    const list = byCat.get(f.category) ?? [];
    list.push(f);
    byCat.set(f.category, list);
  }
  const cats = [...byCat.keys()];
  const permutations = <T>(arr: T[]): T[][] => {
    if (arr.length <= 1) return [arr];
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
      for (const p of permutations(rest)) out.push([arr[i]!, ...p]);
    }
    return out;
  };

  // Every coalition-consistent permutation picks an order of categories, then an order within each category.
  const catPerms = permutations(cats);
  const totals = new Map<string, number>();
  let totalOrders = 0;

  const walk = (catOrder: RiskCategory[], depth: number, prefix: Finding[], prevScore: number) => {
    if (depth === catOrder.length) {
      totalOrders += 1;
      return;
    }
    const items = byCat.get(catOrder[depth]!)!;
    for (const innerPerm of permutations(items)) {
      const nextPrefix = [...prefix];
      let cur = prevScore;
      const deltas: Array<[string, number]> = [];
      for (const f of innerPerm) {
        nextPrefix.push(f);
        const next = rawScore(nextPrefix, policy);
        deltas.push([f.fingerprint, next - cur]);
        cur = next;
      }
      const beforeOrders = totalOrders;
      walk(catOrder, depth + 1, nextPrefix, cur);
      const leavesUnderThis = totalOrders - beforeOrders;
      for (const [fp, d] of deltas) {
        totals.set(fp, (totals.get(fp) ?? 0) + d * leavesUnderThis);
      }
    }
  };

  for (const cp of catPerms) walk(cp, 0, [], 0);
  const out: Record<string, number> = {};
  for (const f of findings) {
    out[f.fingerprint] = totalOrders > 0 ? Math.round(((totals.get(f.fingerprint) ?? 0) / totalOrders) * 100) / 100 : 0;
  }
  return out;
}

describe('exact BigInt DP Owen-Shapley attribution', () => {
  it('matches the analytical saturation counterexample (cap 20, claims 30,5,5,5,5 -> 10 vs proportional 12)', () => {
    const customPolicy: ScoringPolicy = {
      ...DEFAULT_POLICY,
      categories: {
        ...DEFAULT_POLICY.categories,
        vulnerability: { label: 'Vulns', weight: 30, cap: 20 },
      },
      severityMultipliers: { critical: 1, high: 5 / 30, medium: 0.4, low: 0.15, info: 0 },
    };
    // Use exact decimal multipliers: weight 30 * 1 = 30; weight 30 * (1/6) -> instead use weight 50: 0.6=30, 0.1=5.
    const cleanPolicy: ScoringPolicy = {
      ...customPolicy,
      categories: { ...DEFAULT_POLICY.categories, vulnerability: { label: 'Vulns', weight: 50, cap: 20 } },
      severityMultipliers: { critical: 0.6, high: 0.1, medium: 0.4, low: 0.15, info: 0 },
    };
    const findings = [
      makeFinding('big', 'vulnerability', 'critical'),
      makeFinding('s1', 'vulnerability', 'high'),
      makeFinding('s2', 'vulnerability', 'high'),
      makeFinding('s3', 'vulnerability', 'high'),
      makeFinding('s4', 'vulnerability', 'high'),
    ];
    const result = computeOwenShapley(findings, cleanPolicy);
    expect(result.findingOwen.big).toBe(10);
    expect(result.findingOwen.s1).toBe(2.5);
    expect(result.findingOwen.s4).toBe(2.5);
    expect(result.totalAttributed).toBe(20);
  });

  it('matches brute-force Owen values to 0.00 across saturated multi-category globally clamped games', () => {
    const findings = [
      makeFinding('b1', 'blocking_dependency', 'critical'),
      makeFinding('b2', 'blocking_dependency', 'high'),
      makeFinding('b3', 'blocking_dependency', 'medium'),
      makeFinding('v1', 'vulnerability', 'critical'),
      makeFinding('v2', 'vulnerability', 'high'),
      makeFinding('d1', 'failed_deployment', 'critical'),
      makeFinding('p1', 'unmerged_pull_request', 'high'),
      makeFinding('info1', 'incomplete_scope', 'info'),
    ];
    const dp = computeOwenShapley(findings, DEFAULT_POLICY);
    const oracle = bruteForceOwen(findings, DEFAULT_POLICY);

    for (const f of findings) {
      expect(dp.findingOwen[f.fingerprint]).toBeCloseTo(oracle[f.fingerprint]!, 2);
    }
    // Null-player axiom
    expect(dp.findingOwen.info1).toBe(0);
    // Exact efficiency axiom
    const sum = Object.values(dp.findingOwen).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(rawScore(findings, DEFAULT_POLICY), 1);
    // Owen quotient axiom: category findings sum to category Shapley value
    const bSum = (dp.findingOwen.b1 ?? 0) + (dp.findingOwen.b2 ?? 0) + (dp.findingOwen.b3 ?? 0);
    expect(bSum).toBeCloseTo(dp.categoryShapley.blocking_dependency ?? 0, 1);
  });

  it('computes exact work-item Shapley values and deterministic seeded estimates for large scopes', () => {
    const a = assessRelease(
      healthyContext({
        issues: [issue('REL-1'), issue('REL-2'), issue('REL-3')],
        dependencies: [blocker('OPS-1', 'REL-1'), blocker('OPS-2', 'REL-2')],
        pullRequests: [pullRequest('1', { status: 'OPEN', issueKeys: ['REL-1', 'REL-2'] })],
        vulnerabilities: [vulnerability('1', { issueKeys: ['REL-3'] })],
      }),
      { now: NOW },
    );
    expect(a.attribution.issueAttribution.exact).toBe(true);
    const totalIssueShapley = a.attribution.issueAttribution.values.reduce((s, v) => s + v.shapleyPoints, 0);
    expect(totalIssueShapley).toBeCloseTo(a.score, 0);

    // >14 work items falls back to seeded antithetic sampling — deterministic across repeated runs.
    const manyIssues = Array.from({ length: 18 }, (_, i) => issue(`REL-${i + 1}`, { status: 'In Progress', statusCategory: 'indeterminate' }));
    const manyPrs = manyIssues.map((it, i) => pullRequest(String(i + 1), { status: 'OPEN', issueKeys: [it.key] }));
    const big = assessRelease(healthyContext({ issues: manyIssues, pullRequests: manyPrs }), { now: NOW });
    const run1 = computeIssueShapley(big.findings, big.scopeIssueKeys, DEFAULT_POLICY, 'abcdef01');
    const run2 = computeIssueShapley(big.findings, big.scopeIssueKeys, DEFAULT_POLICY, 'abcdef01');
    expect(run1.exact).toBe(false);
    expect(run1.values).toEqual(run2.values);
  });
});

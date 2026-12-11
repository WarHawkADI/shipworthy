import type { GameTheoreticAttribution, IssueShapleyEntry, SaturationDivergence } from '../models/analytics';
import type { Finding, RiskCategory } from '../models/finding';
import { RISK_CATEGORIES } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { round1, round2 } from '../utils/text';
import { pointsFor, rawScore } from './scoring';

/**
 * Exact cooperative game-theoretic risk attribution using BigInt dynamic programming.
 *
 * Grounded in:
 *  - Shapley (1953), "A value for n-person games"
 *  - Owen (1977), "Values of games with a priori unions" (categories as structural coalitions)
 *  - Aziz (2013) & Yamazaki & Matsui (2025, arXiv:2511.22208) (exact DP for capped/bankruptcy games)
 *  - Balog et al. (2017, EJOR) (fairness properties of nonlinear risk allocation)
 *  - Mitchell et al. (2022, JMLR) (antithetic permutation sampling for large work-item sets)
 *
 * Why Owen-Shapley improves on naive proportional scaling:
 *  - Satisfies exact efficiency (Σ Ow_i = score), symmetry, null-player, and the
 *    Owen quotient property (Σ_{i ∈ c} Ow_i = exact Shapley value of category c).
 *  - Properly credits saturation pivotality when caps or the 100-point clamp bind.
 *  - Canonical finding deduplication (by fingerprint) protects against split manipulation.
 */

const EXACT_ISSUE_LIMIT = 14;
const SAMPLE_PERMUTATION_PAIRS = 192;

const FACTORIAL_CACHE: bigint[] = [1n, 1n];
function factorial(n: number): bigint {
  for (let i = FACTORIAL_CACHE.length; i <= n; i++) {
    FACTORIAL_CACHE[i] = (FACTORIAL_CACHE[i - 1] as bigint) * BigInt(i);
  }
  return FACTORIAL_CACHE[n] as bigint;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function bigintRatioToNumber(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n || numerator === 0n) return 0;
  // Scale by 1e6 in BigInt before converting to Number to preserve 6 decimal places without overflow.
  const scaled = (numerator * 1_000_000n) / denominator;
  return Number(scaled) / 1_000_000;
}

interface ScaledFinding {
  finding: Finding;
  weight: number;
}

/** Exact BigInt binomial coefficient C(n, k). */
function binomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  if (k === 0 || k === n) return 1n;
  const r = Math.min(k, n - k);
  let num = 1n;
  let den = 1n;
  for (let i = 1; i <= r; i++) {
    num *= BigInt(n - r + i);
    den *= BigInt(i);
  }
  return num / den;
}

/**
 * Multiplicity-compressed exact BigInt DP for the Owen value of one player of
 * integer weight `playerWeight` inside a category with cap `cap`.
 *
 * Grouping `others` by distinct weight (at most 4 non-zero severities per category)
 * and convolving with exact binomial multiplicities makes complexity depend only
 * on the small cap and distinct-weight count — independent of total finding count n.
 */
function exactWithinCategoryOwen(
  playerWeight: number,
  others: number[],
  cap: number,
  clamp: number,
  outerWeightsByA: Map<number, bigint>,
  mFact: bigint,
): number {
  const nc = others.length + 1;
  if (playerWeight <= 0 || cap <= 0) return 0;

  const weightCounts = new Map<number, number>();
  let zeroCount = 0;
  for (const w of others) {
    if (w <= 0) zeroCount += 1;
    else weightCounts.set(w, (weightCounts.get(w) ?? 0) + 1);
  }

  const distinctOthers = [...weightCounts.entries()].sort((a, b) => a[0] - b[0]);
  const minPos = distinctOthers.length > 0 ? distinctOthers[0]![0] : cap;
  const maxUsefulT = Math.min(others.length - zeroCount, Math.floor((cap - 1) / Math.max(1, minPos)));

  // dp[t] maps exact unsaturated sum x (< cap) -> exact BigInt count of t-subsets.
  let dp: Array<Map<number, bigint>> = Array.from({ length: maxUsefulT + 1 }, () => new Map<number, bigint>());
  dp[0]!.set(0, 1n);

  for (const [w, mult] of distinctOthers) {
    const maxTake = Math.min(mult, Math.floor((cap - 1) / w));
    const binoms: bigint[] = [];
    for (let take = 0; take <= maxTake; take++) binoms[take] = binomial(mult, take);

    const nextDp: Array<Map<number, bigint>> = Array.from({ length: maxUsefulT + 1 }, () => new Map<number, bigint>());
    for (let t = 0; t <= maxUsefulT; t++) {
      const row = dp[t]!;
      if (row.size === 0) continue;
      for (const [sum, count] of row) {
        for (let take = 0; take <= maxTake; take++) {
          const nt = t + take;
          const nsum = sum + take * w;
          if (nt > maxUsefulT || nsum >= cap) break;
          const dst = nextDp[nt]!;
          dst.set(nsum, (dst.get(nsum) ?? 0n) + count * (binoms[take] as bigint));
        }
      }
    }
    dp = nextDp;
  }

  const nFact = factorial(nc);
  const denom = mFact * nFact;
  let numerator = 0n;

  const binomZero: bigint[] = [];
  if (zeroCount > 0) {
    for (let z = 0; z <= zeroCount; z++) binomZero[z] = binomial(zeroCount, z);
  }

  for (let t = 0; t <= maxUsefulT; t++) {
    const row = dp[t]!;
    if (row.size === 0) continue;
    let permWeight = 0n;
    if (zeroCount === 0) {
      permWeight = factorial(t) * factorial(nc - 1 - t);
    } else {
      for (let z = 0; z <= zeroCount; z++) {
        const totalSize = t + z;
        permWeight += (binomZero[z] as bigint) * factorial(totalSize) * factorial(nc - 1 - totalSize);
      }
    }
    for (const [x, count] of row) {
      const innerGain = Math.min(cap, x + playerWeight) - x;
      if (innerGain <= 0) continue;
      let outerWeightedDelta = 0n;
      for (const [a, outerW] of outerWeightsByA) {
        const headroom = clamp - a;
        if (headroom <= x) continue;
        const delta = Math.min(innerGain, headroom - x);
        if (delta > 0) outerWeightedDelta += outerW * BigInt(delta);
      }
      if (outerWeightedDelta > 0n) {
        numerator += permWeight * count * outerWeightedDelta;
      }
    }
  }

  return bigintRatioToNumber(numerator, denom);
}

/**
 * Compute exact Owen-Shapley values with the 10 risk categories as a priori unions.
 * Returns both exact category Shapley values (quotient game) and per-finding Owen values.
 */
export function computeOwenShapley(
  findings: Finding[],
  policy: ScoringPolicy,
): {
  totalAttributed: number;
  categoryShapley: Partial<Record<RiskCategory, number>>;
  findingOwen: Record<string, number>;
} {
  const positive = findings.filter((f) => pointsFor(f, policy) > 0);
  const findingOwen: Record<string, number> = {};
  for (const f of findings) findingOwen[f.fingerprint] = 0;
  if (positive.length === 0) {
    return { totalAttributed: 0, categoryShapley: {}, findingOwen };
  }

  // Scale all centi-points by their GCD so DP tables stay tiny and integer-exact.
  const rawCenti = positive.map((f) => Math.round(pointsFor(f, policy) * 100));
  const capCenti = RISK_CATEGORIES.map((c) => Math.round(policy.categories[c].cap * 100));
  let unit = 10_000; // 100.00 clamp in centi-points
  for (const w of rawCenti) unit = gcd(unit, w);
  for (const c of capCenti) if (c > 0) unit = gcd(unit, c);
  if (unit <= 0) unit = 1;

  const scale = 100 / unit; // scaled units per 1 risk point
  const clampScaled = Math.round(10_000 / unit);

  const byCategory = new Map<RiskCategory, ScaledFinding[]>();
  for (const f of positive) {
    const w = Math.round((pointsFor(f, policy) * 100) / unit);
    const list = byCategory.get(f.category) ?? [];
    list.push({ finding: f, weight: w });
    byCategory.set(f.category, list);
  }

  const activeCategories = [...byCategory.keys()].sort();
  const m = activeCategories.length;
  const mFact = factorial(m);
  const catGamma = new Map<RiskCategory, number>();
  const catCap = new Map<RiskCategory, number>();
  let totalUncappedGamma = 0;

  for (const cat of activeCategories) {
    const cap = Math.round((policy.categories[cat].cap * 100) / unit);
    const sum = (byCategory.get(cat) ?? []).reduce((acc, item) => acc + item.weight, 0);
    const gamma = Math.min(cap, sum);
    catCap.set(cat, cap);
    catGamma.set(cat, gamma);
    totalUncappedGamma += gamma;
  }

  const categoryShapley: Partial<Record<RiskCategory, number>> = {};

  for (let cIdx = 0; cIdx < m; cIdx++) {
    const cat = activeCategories[cIdx] as RiskCategory;
    const gamma = catGamma.get(cat) ?? 0;
    const cap = catCap.get(cat) ?? 0;
    const items = byCategory.get(cat) ?? [];
    const othersGamma = activeCategories.filter((_, idx) => idx !== cIdx).map((other) => catGamma.get(other) ?? 0);

    // Exact outer distribution over all 2^(m-1) <= 512 subsets of other categories.
    const outerWeightsByA = new Map<number, bigint>();
    const subsetCount = 1 << othersGamma.length;
    let catNumerator = 0n;
    for (let mask = 0; mask < subsetCount; mask++) {
      let sum = 0;
      let size = 0;
      for (let bit = 0; bit < othersGamma.length; bit++) {
        if (mask & (1 << bit)) {
          sum += othersGamma[bit] as number;
          size += 1;
        }
      }
      const a = Math.min(clampScaled, sum);
      const weight = factorial(size) * factorial(m - 1 - size);
      outerWeightsByA.set(a, (outerWeightsByA.get(a) ?? 0n) + weight);
      const catMarginal = Math.min(clampScaled, a + gamma) - a;
      if (catMarginal > 0) catNumerator += weight * BigInt(catMarginal);
    }

    const catShapleyScaled = bigintRatioToNumber(catNumerator, mFact);
    categoryShapley[cat] = round2(catShapleyScaled / scale);

    // Fast path 1: neither category cap nor global clamp ever binds.
    const rawSum = items.reduce((acc, it) => acc + it.weight, 0);
    if (rawSum <= cap && totalUncappedGamma <= clampScaled) {
      for (const it of items) {
        findingOwen[it.finding.fingerprint] = round2(it.weight / scale);
      }
      continue;
    }

    // Group identical weights inside this category (equal treatment of equals -> at most 4 groups).
    const distinctWeights = [...new Set(items.map((it) => it.weight))].sort((a, b) => b - a);
    if (distinctWeights.length === 1) {
      const equalShare = round2(catShapleyScaled / (items.length * scale));
      for (const it of items) findingOwen[it.finding.fingerprint] = equalShare;
      continue;
    }

    const allWeights = items.map((it) => it.weight);
    const weightToOwen = new Map<number, number>();
    for (const w of distinctWeights) {
      const idx = allWeights.indexOf(w);
      const others = [...allWeights.slice(0, idx), ...allWeights.slice(idx + 1)];
      const owScaled = exactWithinCategoryOwen(w, others, cap, clampScaled, outerWeightsByA, mFact);
      weightToOwen.set(w, round2(owScaled / scale));
    }
    for (const it of items) {
      findingOwen[it.finding.fingerprint] = weightToOwen.get(it.weight) ?? 0;
    }
  }

  return {
    totalAttributed: round2(Math.min(100, totalUncappedGamma / scale)),
    categoryShapley,
    findingOwen,
  };
}

/** Deterministic 32-bit PRNG (Mulberry32) seeded from a hex digest — zero Math.random. */
function mulberry32(seedHex: string): () => number {
  let state = Number.parseInt(seedHex.slice(0, 8), 16) >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

/**
 * Cooperative game-theoretic attribution over release work items:
 *   v(S) = rawScore({ f ∈ F : relatedIssueKeys(f) ∩ S ≠ ∅ }, policy)
 * Exact for <= 14 risky work items; deterministic seeded antithetic permutation
 * sampling (Mitchell et al. 2022) for larger releases.
 */
export function computeIssueShapley(
  findings: Finding[],
  scopeIssueKeys: string[],
  policy: ScoringPolicy,
  seedHex: string,
): { exact: boolean; samples?: number; values: IssueShapleyEntry[] } {
  const scopeSet = new Set(scopeIssueKeys);
  const relevantFindings = findings
    .filter((f) => pointsFor(f, policy) > 0)
    .map((f) => ({
      finding: f,
      issues: f.relatedIssueKeys.filter((k) => scopeSet.has(k)),
    }))
    .filter((entry) => entry.issues.length > 0);

  const equalSplit = new Map<string, number>();
  for (const { finding, issues } of relevantFindings) {
    const share = finding.contribution / issues.length;
    for (const key of issues) equalSplit.set(key, (equalSplit.get(key) ?? 0) + share);
  }

  const players = [...new Set(relevantFindings.flatMap((entry) => entry.issues))].sort();
  const n = players.length;
  if (n === 0) return { exact: true, values: [] };

  const playerIndex = new Map(players.map((key, idx) => [key, idx]));
  const totalScore = rawScore(
    relevantFindings.map((e) => e.finding),
    policy,
  );
  const shapley = new Float64Array(n);
  let exact = true;
  let samples: number | undefined;

  if (n <= EXACT_ISSUE_LIMIT) {
    const masks = relevantFindings.map((entry) => {
      let mask = 0;
      for (const key of entry.issues) mask |= 1 << (playerIndex.get(key) as number);
      return { finding: entry.finding, mask };
    });
    const subsetCount = 1 << n;
    const values = new Float64Array(subsetCount);
    const popcount = new Uint8Array(subsetCount);
    for (let mask = 1; mask < subsetCount; mask++) {
      popcount[mask] = (popcount[mask >> 1] as number) + (mask & 1);
      const active: Finding[] = [];
      for (const entry of masks) {
        if ((entry.mask & mask) !== 0) active.push(entry.finding);
      }
      values[mask] = rawScore(active, policy);
    }

    const nFact = Number(factorial(n));
    const weights = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      weights[k] = Number(factorial(k) * factorial(n - 1 - k)) / nFact;
    }

    for (let i = 0; i < n; i++) {
      const bit = 1 << i;
      let acc = 0;
      for (let mask = 0; mask < subsetCount; mask++) {
        if ((mask & bit) !== 0) continue;
        const size = popcount[mask] as number;
        const marginal = (values[mask | bit] as number) - (values[mask] as number);
        acc += (weights[size] as number) * marginal;
      }
      shapley[i] = acc;
    }
  } else {
    exact = false;
    samples = SAMPLE_PERMUTATION_PAIRS * 2;
    const rng = mulberry32(seedHex);
    const findingIndicesByPlayer: number[][] = Array.from({ length: n }, () => []);
    relevantFindings.forEach((entry, fIdx) => {
      for (const key of entry.issues) {
        findingIndicesByPlayer[playerIndex.get(key) as number]!.push(fIdx);
      }
    });

    // Incremental rawScore: the same per-category round2 additions in the same order, then the
    // same capped sum over RISK_CATEGORIES, so every coalition value is bit-identical to
    // rawScore(active, policy) while costing O(categories) instead of O(findings) per step.
    const categoryIndex = new Map(RISK_CATEGORIES.map((c, i) => [c, i]));
    const caps = RISK_CATEGORIES.map((c) => policy.categories[c].cap);
    const findingPoints = relevantFindings.map((e) => pointsFor(e.finding, policy));
    const findingCategory = relevantFindings.map((e) => categoryIndex.get(e.finding.category) ?? -1);
    const categoryRaw = new Float64Array(RISK_CATEGORIES.length);
    const covered = new Uint8Array(relevantFindings.length);
    const coalitionScore = (): number => {
      let total = 0;
      for (let c = 0; c < caps.length; c++) total += Math.min(categoryRaw[c] as number, caps[c] as number);
      return Math.min(100, total);
    };

    const evalPermutation = (perm: number[]) => {
      covered.fill(0);
      categoryRaw.fill(0);
      let prev = 0;
      for (const idx of perm) {
        let added = false;
        for (const fIdx of findingIndicesByPlayer[idx]!) {
          if (covered[fIdx] === 0) {
            covered[fIdx] = 1;
            const c = findingCategory[fIdx] as number;
            if (c >= 0) categoryRaw[c] = round2((categoryRaw[c] as number) + (findingPoints[fIdx] as number));
            added = true;
          }
        }
        const next = added ? coalitionScore() : prev;
        shapley[idx] = (shapley[idx] as number) + (next - prev);
        prev = next;
      }
    };

    const perm = Array.from({ length: n }, (_, i) => i);
    for (let p = 0; p < SAMPLE_PERMUTATION_PAIRS; p++) {
      // Fisher-Yates shuffle with deterministic PRNG
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = perm[i] as number;
        perm[i] = perm[j] as number;
        perm[j] = tmp;
      }
      evalPermutation(perm);
      evalPermutation([...perm].reverse());
    }
    for (let i = 0; i < n; i++) shapley[i] = (shapley[i] as number) / samples;
  }

  const values: IssueShapleyEntry[] = players
    .map((issueKey, idx) => {
      const sp = round1(shapley[idx] as number);
      const eq = round1(equalSplit.get(issueKey) ?? 0);
      return {
        issueKey,
        shapleyPoints: sp,
        sharePercent: totalScore > 0 ? Math.min(100, Math.round(((shapley[idx] as number) / totalScore) * 100)) : 0,
        equalSplitPoints: eq,
        delta: round1(sp - eq),
      };
    })
    .sort((a, b) => b.shapleyPoints - a.shapleyPoints || a.issueKey.localeCompare(b.issueKey));

  return { exact, samples, values };
}

export function computeGameTheoreticAttribution(
  findings: Finding[],
  scopeIssueKeys: string[],
  policy: ScoringPolicy,
  seedHex: string,
): GameTheoreticAttribution {
  const { totalAttributed, categoryShapley, findingOwen } = computeOwenShapley(findings, policy);
  const saturationDivergences: SaturationDivergence[] = findings
    .map((f) => {
      const ow = findingOwen[f.fingerprint] ?? 0;
      const delta = round2(ow - f.contribution);
      return {
        fingerprint: f.fingerprint,
        title: f.title,
        proportional: round2(f.contribution),
        owenShapley: ow,
        delta,
      };
    })
    .filter((d) => Math.abs(d.delta) >= 0.05)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.fingerprint.localeCompare(b.fingerprint))
    .slice(0, 8);

  const issueAttribution = computeIssueShapley(findings, scopeIssueKeys, policy, seedHex);
  return {
    method: 'owen-categories-exact',
    totalAttributed,
    categoryShapley,
    findingOwen,
    saturationDivergences,
    issueAttribution,
  };
}

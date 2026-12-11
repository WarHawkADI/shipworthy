import type {
  OptimalRecourse,
  RecoursePlan,
  RecourseTargetResult,
  ScopeTradeoffPlan,
} from '../models/analytics';
import type { Effort, ReadinessStatus, Recommendation } from '../models/assessment';
import type { ReleaseContext } from '../models/evidence';
import type { Finding, RiskCategory } from '../models/finding';
import { RISK_CATEGORIES } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { round2 } from '../utils/text';
import { deriveFindings } from './findings';
import { riskLevelFor, severityRank } from './policy';
import { determineReadiness } from './readiness';
import { recommendationTitle } from './recommendations';
import { finalScore, pointsFor, scoreFindings } from './scoring';
import { computePathToGo, projectOutcome, type ProjectionInput } from './what-if';

/**
 * Exact monotone Pareto actionable recourse & Picard-closed release descoping optimizer.
 *
 * Grounded in:
 *  - Ustun, Spangher & Liu (ACM FAT* 2019): actionable recourse for additive scorecards
 *  - Karimi, Schölkopf & Valera (ACM FAccT 2021 / CSUR 2022): minimal intervention sets
 *  - Kothari, Kulynych, Weng & Ustun (ICLR 2024 Spotlight): formal preclusion verification
 *  - Ignatiev, Narodytska, Asher & Marques-Silva (2021–2026): CXp hitting-set minimality
 *  - Arunkumar (2026, "Right Reason, Wrong Advice"): hitting every independent blocking rule
 *  - Picard (1976) & Domínguez-Ríos et al. (JSS 2019 / arXiv 2024): dependency-closed bi-objective NRP
 */

export const EFFORT_WEIGHTS: Record<Effort, number> = {
  low: 1,
  medium: 3,
  high: 8,
};

const EXACT_BITMASK_LIMIT = 14;
const MAX_SCOPE_CANDIDATES = 8;
const MAX_PARETO_PLANS = 5;
const MAX_LISTED_PLAN_ITEMS = 25;
const LARGE_SCOPE_ISSUE_THRESHOLD = 40;
const LARGE_SCOPE_FINDING_THRESHOLD = 60;
const MAX_GATES_FOR_SCOPE_SEARCH = 25;

const KIND_EFFORT: Record<Finding['kind'], Effort> = {
  open_blocker: 'high',
  open_dependency: 'medium',
  circular_dependency: 'high',
  blocker_priority_issue: 'medium',
  open_vulnerability: 'medium',
  failed_deployment: 'medium',
  failed_build: 'low',
  open_pull_request: 'low',
  unhealthy_component: 'high',
  degraded_component: 'medium',
  unresolved_scope: 'high',
  empty_release: 'low',
  unowned_component: 'low',
  missing_runbook: 'medium',
  stale_runbook: 'low',
  evidence_unavailable: 'low',
  evidence_not_linked: 'medium',
};

function meetsTarget(status: ReadinessStatus, target: 'GO_WITH_CONDITIONS' | 'GO'): boolean {
  return target === 'GO' ? status === 'GO' : status === 'GO' || status === 'GO_WITH_CONDITIONS';
}

function planEffort(recs: Recommendation[]): number {
  return recs.reduce((sum, r) => sum + EFFORT_WEIGHTS[r.effort], 0);
}

/** O(10) incremental evaluator for readiness when testing single-action removals (avoids O(|F|^2)). */
function createIncrementalEvaluator(
  input: ProjectionInput,
  chosen: Recommendation[],
  policy: ScoringPolicy,
) {
  const chosenFps = new Set(chosen.flatMap((r) => r.findingFingerprints));
  const findingByFp = new Map(input.findings.map((f) => [f.fingerprint, f]));
  const catRaw = new Map<RiskCategory, number>();
  for (const cat of RISK_CATEGORIES) catRaw.set(cat, 0);
  let activeGates = 0;
  let activeHigh = 0;

  for (const f of input.findings) {
    if (chosenFps.has(f.fingerprint)) continue;
    catRaw.set(f.category, round2((catRaw.get(f.category) ?? 0) + pointsFor(f, policy)));
    if (f.gating) activeGates += 1;
    if (severityRank(f.severity) <= severityRank('high')) activeHigh += 1;
  }

  const scoreFor = (rawMap: Map<RiskCategory, number>): number => {
    let total = 0;
    for (const cat of RISK_CATEGORIES) {
      total += Math.min(rawMap.get(cat) ?? 0, policy.categories[cat].cap);
    }
    return finalScore(Math.min(100, round2(total)));
  };

  /** Check whether re-introducing `rec` (removing it from the resolved plan) still meets `target`. */
  const stillMeetsWithout = (rec: Recommendation, target: 'GO_WITH_CONDITIONS' | 'GO'): boolean => {
    let gates = activeGates;
    let highs = activeHigh;
    const temp = new Map(catRaw);
    for (const fp of rec.findingFingerprints) {
      const f = findingByFp.get(fp);
      if (!f) continue;
      if (f.gating) gates += 1;
      if (severityRank(f.severity) <= severityRank('high')) highs += 1;
      temp.set(f.category, round2((temp.get(f.category) ?? 0) + pointsFor(f, policy)));
    }
    if (gates > 0) return false;
    const score = scoreFor(temp);
    if (score >= policy.thresholds.noGo) return false;
    if (target === 'GO') return highs === 0 && score < policy.thresholds.conditionalGo;
    return true;
  };

  const reintroduce = (rec: Recommendation) => {
    for (const fp of rec.findingFingerprints) {
      const f = findingByFp.get(fp);
      if (!f) continue;
      if (f.gating) activeGates += 1;
      if (severityRank(f.severity) <= severityRank('high')) activeHigh += 1;
      catRaw.set(f.category, round2((catRaw.get(f.category) ?? 0) + pointsFor(f, policy)));
    }
  };

  return { stillMeetsWithout, reintroduce };
}

/** Verify CXp minimality in O(|chosen|): removing ANY single step from `chosen` must fail to meet `target`. */
function isIrredundant(
  chosen: Recommendation[],
  input: ProjectionInput,
  target: 'GO_WITH_CONDITIONS' | 'GO',
  policy: ScoringPolicy,
): boolean {
  if (chosen.length === 0) return true;
  const evaler = createIncrementalEvaluator(input, chosen, policy);
  for (const rec of chosen) {
    if (evaler.stillMeetsWithout(rec, target)) return false;
  }
  return true;
}

/** Reduce a feasible plan to a provably irredundant minimal subset in O(|chosen|). */
function minimizePlan(
  chosen: Recommendation[],
  input: ProjectionInput,
  target: 'GO_WITH_CONDITIONS' | 'GO',
  policy: ScoringPolicy,
): Recommendation[] {
  const evaler = createIncrementalEvaluator(input, chosen, policy);
  const order = chosen
    .map((rec, idx) => ({ rec, idx, effort: EFFORT_WEIGHTS[rec.effort], rank: rec.rank }))
    .sort((a, b) => b.effort - a.effort || b.rank - a.rank);
  const dropped = new Set<number>();
  for (const { rec, idx } of order) {
    if (evaler.stillMeetsWithout(rec, target)) {
      evaler.reintroduce(rec);
      dropped.add(idx);
    }
  }
  return chosen.filter((_, i) => !dropped.has(i));
}

/** Fast O(|F|) lightweight recommendations for inner scope-tradeoff evaluation (avoids O(|F|^2) counterfactual loop). */
function fastRecommendations(findings: Finding[]): Recommendation[] {
  return findings.map((f, index) => ({
    id: `rec-${f.fingerprint}`,
    rank: index + 1,
    title: recommendationTitle(f),
    action: f.nextStep,
    rationale: f.whyItMatters,
    category: f.category,
    severity: f.severity,
    findingFingerprints: [f.fingerprint],
    expectedScoreReduction: f.contribution,
    clearsGate: f.gating,
    effort: KIND_EFFORT[f.kind],
    owner: f.owner,
  }));
}

function greedyBaseline(
  input: ProjectionInput,
  recommendations: Recommendation[],
  currentStatus: ReadinessStatus,
  target: 'GO_WITH_CONDITIONS' | 'GO',
  policy: ScoringPolicy,
): { steps: number; effort: number } | undefined {
  const path = computePathToGo(input, recommendations, currentStatus, policy);
  const count = target === 'GO' ? path.stepsToGo : path.stepsToGoWithConditions;
  if (count === null || count <= 0) return undefined;
  const prefix = recommendations.slice(0, count);
  return { steps: prefix.length, effort: planEffort(prefix) };
}

function labelParetoPlans(
  plans: Array<{ chosen: Recommendation[]; score: number; status: ReadinessStatus; irredundant: boolean }>,
  greedy: { steps: number; effort: number } | undefined,
  target: 'GO_WITH_CONDITIONS' | 'GO',
): RecoursePlan[] {
  // Sort by (totalEffort asc, steps asc, canonical ids asc) and keep Pareto non-dominated on (steps, effort).
  const sorted = [...plans].sort((a, b) => {
    const ea = planEffort(a.chosen);
    const eb = planEffort(b.chosen);
    if (ea !== eb) return ea - eb;
    if (a.chosen.length !== b.chosen.length) return a.chosen.length - b.chosen.length;
    return a.chosen.map((r) => r.id).join(',').localeCompare(b.chosen.map((r) => r.id).join(','));
  });

  const nonDominated: typeof sorted = [];
  let minStepsSeen = Number.POSITIVE_INFINITY;
  for (const plan of sorted) {
    if (plan.chosen.length < minStepsSeen) {
      nonDominated.push(plan);
      minStepsSeen = plan.chosen.length;
    }
  }

  return nonDominated.slice(0, MAX_PARETO_PLANS).map((plan, idx) => {
    const steps = plan.chosen.length;
    const totalEffort = planEffort(plan.chosen);
    const label =
      nonDominated.length === 1
        ? `Optimal plan to ${target === 'GO' ? 'Go' : 'Go with conditions'}`
        : idx === 0
          ? 'Lowest effort'
          : idx === nonDominated.length - 1
            ? 'Fewest steps'
            : `Balanced trade-off #${idx}`;
    const savesVsGreedy =
      greedy && (greedy.steps > steps || greedy.effort > totalEffort)
        ? {
            stepsSaved: Math.max(0, greedy.steps - steps),
            effortSaved: Math.max(0, greedy.effort - totalEffort),
          }
        : undefined;
    return {
      id: `recourse-${target.toLowerCase()}-${idx + 1}`,
      label,
      steps,
      totalEffort,
      actionIds: plan.chosen.slice(0, MAX_LISTED_PLAN_ITEMS).map((r) => r.id),
      actionTitles: plan.chosen.slice(0, MAX_LISTED_PLAN_ITEMS).map((r) => r.title),
      findingFingerprints: plan.chosen.slice(0, MAX_LISTED_PLAN_ITEMS).flatMap((r) => r.findingFingerprints),
      projectedScore: plan.score,
      projectedStatus: plan.status,
      irredundant: plan.irredundant,
      savesVsGreedy,
    };
  });
}

/**
 * Exact monotone Pareto recourse solver for a target readiness verdict.
 * Exploits verdict monotonicity: forced actions (gates, plus high-severity for Go)
 * are fixed first; remaining optional actions are solved via exact Pareto DP with
 * superset-dominance pruning.
 */
export function solveTargetRecourse(
  input: ProjectionInput,
  recommendations: Recommendation[],
  currentStatus: ReadinessStatus,
  target: 'GO_WITH_CONDITIONS' | 'GO',
  policy: ScoringPolicy,
  options: { includeGreedyComparison?: boolean } = {},
): RecourseTargetResult {
  if (meetsTarget(currentStatus, target)) {
    return { target, reachable: true, alreadyMet: true, exact: true, preclusionReasons: [], paretoPlans: [] };
  }

  // Kothari et al. (ICLR 2024) preclusion verification: can ANY subset reach the target?
  const allFingerprints = new Set(input.findings.map((f) => f.fingerprint));
  const allResolved = projectOutcome(input, allFingerprints, policy);
  if (!meetsTarget(allResolved.status, target)) {
    return {
      target,
      reachable: false,
      alreadyMet: false,
      exact: true,
      preclusionReasons: allResolved.reasons,
      paretoPlans: [],
    };
  }

  const greedy =
    options.includeGreedyComparison === false
      ? undefined
      : greedyBaseline(input, recommendations, currentStatus, target, policy);
  const findingByFp = new Map(input.findings.map((f) => [f.fingerprint, f]));
  const isForced = (rec: Recommendation): boolean => {
    if (rec.clearsGate) return true;
    if (target === 'GO') {
      return rec.findingFingerprints.some((fp) => {
        const f = findingByFp.get(fp);
        return f !== undefined && severityRank(f.severity) <= severityRank('high');
      });
    }
    return false;
  };

  const forced = recommendations.filter(isForced);
  const optional = recommendations.filter((r) => !isForced(r) && r.severity !== 'info');
  const forcedSet = new Set(forced.flatMap((r) => r.findingFingerprints));
  const afterForced = projectOutcome(input, forcedSet, policy);

  if (meetsTarget(afterForced.status, target)) {
    const minimal = minimizePlan(forced, input, target, policy);
    const minSet = new Set(minimal.flatMap((r) => r.findingFingerprints));
    const finalOutcome = projectOutcome(input, minSet, policy);
    return {
      target,
      reachable: true,
      alreadyMet: false,
      exact: true,
      preclusionReasons: [],
      paretoPlans: labelParetoPlans(
        [
          {
            chosen: minimal,
            score: finalOutcome.score,
            status: finalOutcome.status,
            irredundant: isIrredundant(minimal, input, target, policy),
          },
        ],
        greedy,
        target,
      ),
    };
  }

  const feasible: Array<{ chosen: Recommendation[]; score: number; status: ReadinessStatus; irredundant: boolean }> = [];
  let exact = true;

  if (optional.length <= EXACT_BITMASK_LIMIT) {
    // Exact monotone Pareto DP over bitmasks with superset-dominance pruning.
    interface State {
      mask: number;
      steps: number;
      effort: number;
    }
    let frontier: State[] = [{ mask: 0, steps: forced.length, effort: planEffort(forced) }];
    const feasibleMasks: State[] = [];

    const isFeasibleDominated = (steps: number, effort: number) =>
      feasibleMasks.some((f) => f.steps <= steps && f.effort <= effort);

    for (let i = 0; i < optional.length; i++) {
      const bit = 1 << i;
      const optEffort = EFFORT_WEIGHTS[optional[i]!.effort];
      const nextFrontier: State[] = [...frontier];
      for (const st of frontier) {
        const candSteps = st.steps + 1;
        const candEffort = st.effort + optEffort;
        if (isFeasibleDominated(candSteps, candEffort)) continue;
        const candMask = st.mask | bit;
        const resolved = new Set(forcedSet);
        for (let b = 0; b <= i; b++) {
          if (candMask & (1 << b)) {
            for (const fp of optional[b]!.findingFingerprints) resolved.add(fp);
          }
        }
        const outcome = projectOutcome(input, resolved, policy);
        if (meetsTarget(outcome.status, target)) {
          feasibleMasks.push({ mask: candMask, steps: candSteps, effort: candEffort });
        } else {
          nextFrontier.push({ mask: candMask, steps: candSteps, effort: candEffort });
        }
      }
      // Superset-dominance pruning on remaining infeasible states:
      // if B covers a superset of A's resolved optional findings with <= steps and <= effort, drop A.
      nextFrontier.sort((a, b) => a.effort - b.effort || a.steps - b.steps || b.mask - a.mask);
      const pruned: State[] = [];
      for (const cand of nextFrontier) {
        if (isFeasibleDominated(cand.steps, cand.effort)) continue;
        const dominated = pruned.some(
          (other) => other.steps <= cand.steps && other.effort <= cand.effort && (other.mask & cand.mask) === cand.mask,
        );
        if (!dominated) pruned.push(cand);
      }
      frontier = pruned;
    }

    // Extract Pareto-optimal feasible masks and verify irredundancy
    feasibleMasks.sort((a, b) => a.effort - b.effort || a.steps - b.steps || a.mask - b.mask);
    let minSteps = Number.POSITIVE_INFINITY;
    for (const fm of feasibleMasks) {
      if (fm.steps >= minSteps) continue;
      minSteps = fm.steps;
      const chosen = [...forced];
      for (let b = 0; b < optional.length; b++) {
        if (fm.mask & (1 << b)) chosen.push(optional[b]!);
      }
      const resolved = new Set(chosen.flatMap((r) => r.findingFingerprints));
      const outcome = projectOutcome(input, resolved, policy);
      feasible.push({
        chosen,
        score: outcome.score,
        status: outcome.status,
        irredundant: isIrredundant(chosen, input, target, policy),
      });
    }
  } else {
    // Large release (>14 optional findings): generate two strong minimized plans —
    // (1) lowest-effort-per-point first, (2) highest-point-reduction first — and minimize both for CXp irredundancy.
    exact = false;
    const strategies: Recommendation[][] = [
      [...optional].sort((a, b) => {
        const ra = a.expectedScoreReduction / EFFORT_WEIGHTS[a.effort];
        const rb = b.expectedScoreReduction / EFFORT_WEIGHTS[b.effort];
        return rb - ra || EFFORT_WEIGHTS[a.effort] - EFFORT_WEIGHTS[b.effort] || a.rank - b.rank;
      }),
      [...optional].sort((a, b) => b.expectedScoreReduction - a.expectedScoreReduction || a.rank - b.rank),
    ];
    for (const order of strategies) {
      const chosen = [...forced];
      const resolved = new Set(forcedSet);
      for (const rec of order) {
        chosen.push(rec);
        for (const fp of rec.findingFingerprints) resolved.add(fp);
        if (meetsTarget(projectOutcome(input, resolved, policy).status, target)) break;
      }
      const minimal = minimizePlan(chosen, input, target, policy);
      const minSet = new Set(minimal.flatMap((r) => r.findingFingerprints));
      const outcome = projectOutcome(input, minSet, policy);
      if (meetsTarget(outcome.status, target)) {
        feasible.push({
          chosen: minimal,
          score: outcome.score,
          status: outcome.status,
          irredundant: isIrredundant(minimal, input, target, policy),
        });
      }
    }
  }

  return {
    target,
    reachable: feasible.length > 0,
    alreadyMet: false,
    exact,
    preclusionReasons: [],
    paretoPlans: labelParetoPlans(feasible, greedy, target),
  };
}

/**
 * Picard (1976) dependency closure on in-release dependencies:
 * if work item `u` is descoped, any release work item `v` that depends on `u`
 * must also be descoped so the shipped subset stays dependency-consistent.
 */
export function picardDescopeClosure(seed: Iterable<string>, context: ReleaseContext): { closed: string[]; added: string[] } {
  const scopeSet = new Set(context.issues.map((i) => i.key));
  const seedSet = new Set<string>();
  for (const k of seed) if (scopeSet.has(k)) seedSet.add(k);

  const dependents = new Map<string, string[]>();
  for (const dep of context.dependencies) {
    if (scopeSet.has(dep.blockerKey) && scopeSet.has(dep.blockedKey)) {
      const list = dependents.get(dep.blockerKey) ?? [];
      list.push(dep.blockedKey);
      dependents.set(dep.blockerKey, list);
    }
  }

  const closed = new Set(seedSet);
  const queue = [...seedSet];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++] as string;
    for (const next of dependents.get(cur) ?? []) {
      if (!closed.has(next)) {
        closed.add(next);
        queue.push(next);
      }
    }
  }
  const added = [...closed].filter((k) => !seedSet.has(k)).sort();
  return { closed: [...closed].sort(), added };
}

/**
 * Build the faithful residual ReleaseContext if `descoped` work items were moved
 * to a later fix version. Component-level findings/vulnerabilities remain if any
 * remaining work item still modifies that component!
 */
export function contextWithoutIssues(context: ReleaseContext, descoped: ReadonlySet<string>): ReleaseContext {
  const remainingIssues = context.issues.filter((i) => !descoped.has(i.key));
  const remainingKeys = new Set(remainingIssues.map((i) => i.key));
  const remainingComponents = new Set(remainingIssues.flatMap((i) => i.components.map((c) => c.toLowerCase())));

  // Preserve multi-hop upstream dependencies that still reach any remaining release issue.
  const upstreamByBlocked = new Map<string, string[]>();
  for (const dep of context.dependencies) {
    const list = upstreamByBlocked.get(dep.blockedKey) ?? [];
    list.push(dep.blockerKey);
    upstreamByBlocked.set(dep.blockedKey, list);
  }
  const activeBlockedNodes = new Set<string>(remainingKeys);
  const backQueue = [...remainingKeys];
  for (let head = 0; head < backQueue.length; head++) {
    const cur = backQueue[head] as string;
    for (const blockerKey of upstreamByBlocked.get(cur) ?? []) {
      if (!activeBlockedNodes.has(blockerKey)) {
        activeBlockedNodes.add(blockerKey);
        backQueue.push(blockerKey);
      }
    }
  }

  const filterKeys = (keys: string[]) => keys.filter((k) => remainingKeys.has(k));

  return {
    ...context,
    issues: remainingIssues,
    dependencies: context.dependencies.filter((d) => activeBlockedNodes.has(d.blockedKey)),
    pullRequests: context.pullRequests
      .map((p) => ({ ...p, issueKeys: filterKeys(p.issueKeys) }))
      .filter((p) => p.issueKeys.length > 0),
    builds: context.builds
      .map((b) => ({ ...b, issueKeys: filterKeys(b.issueKeys) }))
      .filter((b) => b.issueKeys.length > 0),
    deployments: context.deployments
      .map((d) => ({ ...d, issueKeys: filterKeys(d.issueKeys) }))
      .filter((d) => d.issueKeys.length > 0),
    vulnerabilities: context.vulnerabilities
      .map((v) => ({ ...v, issueKeys: filterKeys(v.issueKeys) }))
      .filter(
        (v) =>
          v.issueKeys.length > 0 ||
          v.componentNames.some((c) => remainingComponents.has(c.toLowerCase())),
      ),
    components: context.components
      .filter((c) => remainingComponents.has(c.name.toLowerCase()))
      .map((c) => ({ ...c, issueKeys: filterKeys(c.issueKeys) })),
    documents: context.documents.filter(
      (doc) =>
        doc.componentNames.length === 0 ||
        doc.componentNames.some((c) => remainingComponents.has(c.toLowerCase())),
    ),
  };
}

/**
 * Bi-objective Fix-vs-Descope Pareto optimizer: finds minimal Picard-closed sets
 * of work items whose deferral reduces the remaining fix effort needed to reach
 * Go with conditions (or Go). Re-evaluates every candidate with the real engine.
 */
export function solveScopeTradeoffs(
  context: ReleaseContext,
  baseInput: ProjectionInput,
  baseRecs: Recommendation[],
  baseStatus: ReadinessStatus,
  policy: ScoringPolicy,
  now: Date,
): ScopeTradeoffPlan[] {
  if (baseStatus === 'GO' || context.issues.length <= 1) return [];
  if (baseInput.findings.filter((f) => f.gating).length > MAX_GATES_FOR_SCOPE_SEARCH) return [];
  const target: 'GO_WITH_CONDITIONS' | 'GO' = baseStatus === 'GO_WITH_CONDITIONS' ? 'GO' : 'GO_WITH_CONDITIONS';

  // Pick candidate work items involved in positive-risk findings, gating-involved items first.
  const issueWeight = new Map<string, number>();
  const scopeSet = new Set(context.issues.map((i) => i.key));
  for (const f of baseInput.findings) {
    const boost = f.gating ? 100 : f.contribution;
    for (const key of f.relatedIssueKeys) {
      if (scopeSet.has(key)) issueWeight.set(key, (issueWeight.get(key) ?? 0) + boost);
    }
  }
  const isLarge =
    context.issues.length > LARGE_SCOPE_ISSUE_THRESHOLD || baseInput.findings.length > LARGE_SCOPE_FINDING_THRESHOLD;
  const candidateLimit = isLarge ? 5 : MAX_SCOPE_CANDIDATES;
  const candidates = [...issueWeight.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, candidateLimit)
    .map(([k]) => k);

  if (candidates.length === 0) return [];

  const baselineRecourse = solveTargetRecourse(baseInput, baseRecs, baseStatus, target, policy);
  const baselineBest = baselineRecourse.paretoPlans[0];
  const results: ScopeTradeoffPlan[] = [];

  if (baselineRecourse.reachable) {
    results.push({
      id: 'scope-keep-all',
      label: 'Ship full scope (fix blockers)',
      descopedIssues: [],
      closureAdded: [],
      remainingIssueCount: context.issues.length,
      remainingScore: scoreFindings(baseInput.findings, policy).breakdown.score,
      remainingStatus: baseStatus,
      remainingBlockers: baseInput.findings.filter((f) => f.gating).length,
      remainingFixSteps: baselineBest?.steps ?? 0,
      remainingFixEffort: baselineBest?.totalEffort ?? 0,
      remainingFixTitles: (baselineBest?.actionTitles ?? []).slice(0, MAX_LISTED_PLAN_ITEMS),
    });
  }

  // Evaluate subsets up to size 3 (or 2 on large releases) for instant deterministic responses.
  const maxDrop = Math.min(isLarge ? 2 : 3, candidates.length, context.issues.length - 1);
  const seenClosures = new Set<string>(['']);

  const evaluateSubset = (seed: string[]) => {
    const { closed, added } = picardDescopeClosure(seed, context);
    if (closed.length === 0 || closed.length >= context.issues.length) return;
    const key = closed.join(',');
    if (seenClosures.has(key)) return;
    seenClosures.add(key);

    const residualCtx = contextWithoutIssues(context, new Set(closed));
    const drafts = deriveFindings(residualCtx, policy, now);
    const { findings, breakdown } = scoreFindings(drafts, policy);
    const riskLevel = riskLevelFor(breakdown.score, policy);
    const readiness = determineReadiness({
      findings,
      score: breakdown.score,
      riskLevel,
      confidence: baseInput.confidence,
      coverage: baseInput.coverage,
      issueCount: residualCtx.issues.length,
      policy,
    });
    const recs = fastRecommendations(findings);
    const residualInput: ProjectionInput = {
      findings,
      confidence: baseInput.confidence,
      coverage: baseInput.coverage,
      issueCount: residualCtx.issues.length,
    };
    const recourse = solveTargetRecourse(residualInput, recs, readiness.status, target, policy, {
      includeGreedyComparison: false,
    });
    if (!recourse.reachable) return;
    const best = recourse.paretoPlans[0];
    const fixSteps = recourse.alreadyMet ? 0 : (best?.steps ?? 0);
    const fixEffort = recourse.alreadyMet ? 0 : (best?.totalEffort ?? 0);

    results.push({
      id: `scope-drop-${closed.join('-').toLowerCase()}`,
      label: fixSteps === 0 ? 'Ship today via descope only' : `Hybrid: descope ${closed.length} + ${fixSteps} fix${fixSteps === 1 ? '' : 'es'}`,
      descopedIssues: closed,
      closureAdded: added,
      remainingIssueCount: residualCtx.issues.length,
      remainingScore: breakdown.score,
      remainingStatus: readiness.status,
      remainingBlockers: findings.filter((f) => f.gating).length,
      remainingFixSteps: fixSteps,
      remainingFixEffort: fixEffort,
      remainingFixTitles: recourse.alreadyMet ? [] : (best?.actionTitles ?? []).slice(0, MAX_LISTED_PLAN_ITEMS),
    });
  };

  // Generate combinations of size 1..maxDrop canonically
  const buildCombos = (start: number, picked: string[]) => {
    if (picked.length > 0) evaluateSubset(picked);
    if (picked.length >= maxDrop) return;
    for (let i = start; i < candidates.length; i++) {
      picked.push(candidates[i]!);
      buildCombos(i + 1, picked);
      picked.pop();
    }
  };
  buildCombos(0, []);

  // Extract Pareto frontier minimizing (descopedIssues.length, remainingFixEffort, remainingScore)
  results.sort(
    (a, b) =>
      a.descopedIssues.length - b.descopedIssues.length ||
      a.remainingFixEffort - b.remainingFixEffort ||
      a.remainingScore - b.remainingScore ||
      a.id.localeCompare(b.id),
  );
  const pareto: ScopeTradeoffPlan[] = [];
  let bestEffort = Number.POSITIVE_INFINITY;
  let bestScoreAtEffort = Number.POSITIVE_INFINITY;
  for (const plan of results) {
    const improvesEffort = plan.remainingFixEffort < bestEffort;
    const improvesScoreAtZero = plan.remainingFixEffort === bestEffort && plan.remainingScore + 5 < bestScoreAtEffort;
    if (improvesEffort || improvesScoreAtZero) {
      pareto.push(plan);
      if (plan.remainingFixEffort < bestEffort) {
        bestEffort = plan.remainingFixEffort;
        bestScoreAtEffort = plan.remainingScore;
      } else {
        bestScoreAtEffort = Math.min(bestScoreAtEffort, plan.remainingScore);
      }
    }
  }
  return pareto.slice(0, 5);
}

export function computeOptimalRecourse(
  context: ReleaseContext,
  input: ProjectionInput,
  recommendations: Recommendation[],
  currentStatus: ReadinessStatus,
  policy: ScoringPolicy,
  now: Date,
): OptimalRecourse {
  return {
    effortWeights: { ...EFFORT_WEIGHTS },
    toGoWithConditions: solveTargetRecourse(input, recommendations, currentStatus, 'GO_WITH_CONDITIONS', policy),
    toGo: solveTargetRecourse(input, recommendations, currentStatus, 'GO', policy),
    scopeTradeoffs: solveScopeTradeoffs(context, input, recommendations, currentStatus, policy, now),
  };
}

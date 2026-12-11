import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { picardDescopeClosure, solveTargetRecourse } from '../../src/core/recourse';
import { projectionInput } from '../../src/core/what-if';
import { blocker, coverageAll, healthyContext, issue, NOW, pullRequest, runbook, vulnerability } from '../fixtures/context';
import { createHarness } from '../fixtures/harness';

describe('exact monotone Pareto actionable recourse', () => {
  it('finds a strictly lower-effort irredundant plan than greedy when effort differs across options', () => {
    // 2 medium findings (each 3.2 pts, effort low=1) + 1 medium finding with higher effort (unresolved_scope: 4 pts, effort high=8).
    // Configure threshold conditionalGo = 5 so score starts at 10.4 (GO_WITH_CONDITIONS) and needs < 5 (drop >= 5.5).
    // Greedy picks unresolved_scope (4 pts, effort 8) + 1 stale runbook (3.2 pts, effort 1) = effort 9.
    // Exact Pareto DP picks the two low-effort stale runbooks (3.2 + 3.2 = 6.4 pts -> score 4 < 5) at total effort 2!
    const policy = { ...DEFAULT_POLICY, thresholds: { conditionalGo: 5, noGo: 60 } };
    const ctx = healthyContext({
      issues: [
        issue('REL-1', { components: ['svc-a'], status: 'In Progress', statusCategory: 'indeterminate' }),
        issue('REL-2', { components: ['svc-b'], status: 'Done', statusCategory: 'done' }),
        issue('REL-3', { components: ['svc-a'], status: 'Done', statusCategory: 'done' }),
      ],
      components: [
        { id: 'c1', name: 'svc-a', ownerName: 'Team A', health: 'healthy', issueKeys: ['REL-1', 'REL-3'], provenance: { source: 'jira', fetchedAt: NOW.toISOString() } },
        { id: 'c2', name: 'svc-b', ownerName: 'Team B', health: 'healthy', issueKeys: ['REL-2'], provenance: { source: 'jira', fetchedAt: NOW.toISOString() } },
      ],
      documents: [runbook('rb-a', ['svc-a'], 200), runbook('rb-b', ['svc-b'], 200)],
    });
    const a = assessRelease(ctx, { now: NOW, policy });
    const recourse = solveTargetRecourse(projectionInput(a), a.recommendations, a.readiness.status, 'GO', policy);
    expect(recourse.reachable).toBe(true);
    expect(recourse.exact).toBe(true);
    const best = recourse.paretoPlans[0]!;
    expect(best.totalEffort).toBe(2);
    expect(best.steps).toBe(2);
    expect(best.irredundant).toBe(true);
    expect(best.projectedStatus).toBe('GO');
    expect(best.savesVsGreedy?.effortSaved).toBeGreaterThan(0);
  });

  it('issues a formal preclusion certificate when missing evidence blocks Go even if all findings are fixed', () => {
    const a = assessRelease(
      healthyContext({
        vulnerabilities: [vulnerability('1')],
        dependencies: [],
        coverage: coverageAll('complete', { dependencies: 'error' }),
      }),
      { now: NOW },
    );
    expect(a.recourse.toGo.reachable).toBe(false);
    expect(a.recourse.toGo.preclusionReasons.some((r) => /dependenc/i.test(r))).toBe(true);
  });
});

describe('Picard-closed Fix-vs-Descope release scope optimization', () => {
  it('enforces Picard dependency closure so descoping a prerequisite pulls in its in-release dependents', () => {
    const ctx = healthyContext({
      issues: [issue('REL-1'), issue('REL-2'), issue('REL-3')],
      dependencies: [blocker('REL-1', 'REL-2'), blocker('REL-2', 'REL-3')],
    });
    const closure = picardDescopeClosure(['REL-1'], ctx);
    expect(closure.closed).toEqual(['REL-1', 'REL-2', 'REL-3']);
    expect(closure.added).toEqual(['REL-2', 'REL-3']);
  });

  it('finds hybrid Fix-vs-Descope trade-offs on demo v2.4.0 without falsely dropping component-wide CVEs', async () => {
    const svc = createHarness().service();
    const { assessment } = await svc.assess('demo', undefined, 'demo-2.4.0');
    const tradeoffs = assessment.recourse.scopeTradeoffs;
    expect(tradeoffs.length).toBeGreaterThanOrEqual(2);

    const keepAll = tradeoffs.find((t) => t.descopedIssues.length === 0)!;
    expect(keepAll.remainingFixSteps).toBe(3);
    expect(keepAll.remainingFixEffort).toBe(19);

    // Descoping PAY-201 + PAY-202 ships 10/12 items and clears both blocking chains,
    // leaving only Patch CVE-2026-31337 (effort 3) because other items still touch refunds-api!
    const hybrid = tradeoffs.find((t) => t.descopedIssues.includes('PAY-201') && t.descopedIssues.includes('PAY-202'));
    expect(hybrid).toBeDefined();
    expect(hybrid!.remainingFixSteps).toBe(1);
    expect(hybrid!.remainingFixEffort).toBe(3);
    expect(hybrid!.remainingFixTitles).toEqual(['Patch CVE-2026-31337']);
  });

  it('finds a pure zero-fix descope path when gating issues are isolated from remaining components', () => {
    const ctx = healthyContext({
      issues: [
        issue('REL-1', { components: ['core-api'] }),
        issue('REL-2', { components: ['core-api'] }),
        issue('REL-3', { components: ['core-api'], status: 'In Progress', statusCategory: 'indeterminate' }),
      ],
      dependencies: [blocker('OPS-1', 'REL-3')],
      pullRequests: [pullRequest('1'), pullRequest('2', { status: 'OPEN', issueKeys: ['REL-3'] })],
    });
    const a = assessRelease(ctx, { now: NOW });
    const pureDescope = a.recourse.scopeTradeoffs.find((t) => t.remainingFixSteps === 0);
    expect(pureDescope).toBeDefined();
    expect(pureDescope?.descopedIssues).toEqual(['REL-3']);
    expect(pureDescope?.remainingStatus).toBe('GO');
  });

  it('preserves multi-hop upstream dependencies for remaining issues when evaluating a descope candidate', () => {
    const ctx = healthyContext({
      issues: [issue('REL-1'), issue('REL-2')],
      dependencies: [blocker('PLAT-10', 'REL-1'), blocker('INFRA-99', 'PLAT-10')],
    });
    const a = assessRelease(ctx, { now: NOW });
    // Descoping REL-2 leaves REL-1, which is STILL transitively blocked by INFRA-99 -> PLAT-10 -> REL-1.
    const dropRel2 = a.recourse.scopeTradeoffs.find((t) => t.descopedIssues.length === 1 && t.descopedIssues[0] === 'REL-2');
    expect(dropRel2).toBeUndefined();
    // Descoping REL-1 clears both PLAT-10 and transitive INFRA-99, enabling zero-fix Go!
    const dropRel1 = a.recourse.scopeTradeoffs.find((t) => t.descopedIssues.includes('REL-1') && t.remainingFixSteps === 0);
    expect(dropRel1).toBeDefined();
  });
});

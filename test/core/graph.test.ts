import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { detectDependencyCycles } from '../../src/core/graph';
import { blocker, component, healthyContext, issue, NOW, pullRequest, vulnerability } from '../fixtures/context';

describe('multi-hop graph blast-radius intelligence', () => {
  it('detects circular blocking deadlocks via Tarjan SCC and emits a critical gating finding', () => {
    const ctx = healthyContext({
      issues: [
        issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate' }),
        issue('REL-2', { status: 'In Progress', statusCategory: 'indeterminate' }),
        issue('REL-3', { status: 'In Progress', statusCategory: 'indeterminate' }),
      ],
      dependencies: [
        blocker('REL-1', 'REL-2'),
        blocker('REL-2', 'REL-3'),
        blocker('REL-3', 'REL-1'),
      ],
    });
    const cycles = detectDependencyCycles(ctx);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.nodes).toEqual(['REL-1', 'REL-2', 'REL-3']);
    expect(cycles[0]!.witnessCycle[0]).toBe(cycles[0]!.witnessCycle.at(-1));

    const a = assessRelease(ctx, { now: NOW });
    expect(a.graph.cycles).toHaveLength(1);
    const finding = a.findings.find((f) => f.kind === 'circular_dependency');
    expect(finding).toBeDefined();
    expect(finding?.gating).toBe(true);
    expect(a.readiness.status).toBe('NO_GO');
  });

  it('tracks multi-hop blocking chain depth and attributes transitive upstream blockers to release issues', () => {
    const ctx = healthyContext({
      issues: [issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate', assigneeName: 'Alice' })],
      dependencies: [
        blocker('PLAT-10', 'REL-1', { blockerAssigneeName: 'Bob' }),
        blocker('INFRA-99', 'PLAT-10', { blockerAssigneeName: 'Carol' }),
      ],
    });
    const a = assessRelease(ctx, { now: NOW });
    expect(a.graph.maxDependencyDepth).toBe(2);
    const transitiveFinding = a.findings.find((f) => f.fingerprint === 'open_blocker:INFRA-99');
    expect(transitiveFinding).toBeDefined();
    expect(transitiveFinding?.title).toContain('transitively blocks');
    expect(transitiveFinding?.relatedIssueKeys).toContain('REL-1');
    expect(a.graph.coordinationFlags.some((f) => f.blockerKey === 'PLAT-10' && f.blockedKey === 'REL-1')).toBe(true);
  });

  it('guarantees leaky Noisy-OR cascade bounds 0 <= L <= U <= 1 with witness paths and chokepoints', () => {
    const a = assessRelease(
      healthyContext({
        issues: [
          issue('REL-1', { components: ['payments'], status: 'In Progress', statusCategory: 'indeterminate', assigneeName: 'Dana' }),
          issue('REL-2', { components: ['payments'], status: 'In Progress', statusCategory: 'indeterminate', assigneeName: 'Dana' }),
          issue('REL-3', { components: ['ledger'], status: 'In Progress', statusCategory: 'indeterminate', assigneeName: 'Dana' }),
        ],
        components: [
          component('payments', { ownerName: 'Dana', issueKeys: ['REL-1', 'REL-2'] }),
          component('ledger', { ownerName: 'Dana', health: 'unhealthy', issueKeys: ['REL-3'] }),
        ],
        dependencies: [blocker('OPS-1', 'REL-1', { blockerAssigneeName: 'Dana' })],
        pullRequests: [pullRequest('1', { status: 'OPEN', author: 'Dana', issueKeys: ['REL-1'] })],
        vulnerabilities: [vulnerability('1', { severity: 'critical', componentNames: ['payments'], issueKeys: ['REL-1'] })],
      }),
      { now: NOW },
    );
    const { lowerBound, upperBound, topPaths } = a.graph.cascadeRisk;
    expect(lowerBound).toBeGreaterThan(0);
    expect(lowerBound).toBeLessThanOrEqual(upperBound);
    expect(upperBound).toBeLessThanOrEqual(1);
    expect(topPaths.length).toBeGreaterThan(0);
    expect(topPaths[0]!.path.at(-1)).toBe('v1.0.0');
    expect(a.graph.chokepoints.some((c) => c.key === 'payments' && c.dominatedWorkItems === 2)).toBe(true);
    // Single owner Dana covers all active items -> bus factor 1, atRisk true!
    expect(a.graph.busFactor.value).toBe(1);
    expect(a.graph.busFactor.atRisk).toBe(true);
    expect(a.graph.dispersion.componentCount).toBe(2);
    expect(a.graph.dispersion.giniSimpson).toBeGreaterThan(0);
  });
});

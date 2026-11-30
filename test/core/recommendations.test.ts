import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { buildIssueRiskView } from '../../src/core/issue-risk';
import { blocker, component, healthyContext, issue, NOW, pullRequest, runbook, vulnerability } from '../fixtures/context';

const risky = () =>
  assessRelease(
    healthyContext({
      issues: [
        issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate', assigneeName: 'Dana' }),
        issue('REL-2', { status: 'In Progress', statusCategory: 'indeterminate' }),
        issue('REL-3'),
      ],
      dependencies: [blocker('OPS-1', 'REL-1', { blockerAssigneeName: 'Priya' }), blocker('OPS-2', 'REL-2')],
      pullRequests: [pullRequest('11', { status: 'OPEN', issueKeys: ['REL-3'], author: 'Wei' })],
      vulnerabilities: [vulnerability('5', { severity: 'high' })],
      components: [component('core-api', { issueKeys: ['REL-1', 'REL-2', 'REL-3'] })],
      documents: [runbook('rb', ['core-api'], 100)],
    }),
    { now: NOW },
  );

describe('recommendations', () => {
  it('ranks release gates first, then by score reduction', () => {
    const a = risky();
    const recs = a.recommendations;
    expect(recs.map((r) => r.rank)).toEqual(recs.map((_, i) => i + 1));
    const firstNonGate = recs.findIndex((r) => !r.clearsGate);
    expect(recs.slice(0, firstNonGate).every((r) => r.clearsGate)).toBe(true);
    expect(recs.slice(firstNonGate).every((r) => !r.clearsGate)).toBe(true);
    for (let i = firstNonGate + 1; i < recs.length; i++) {
      expect(recs[i - 1]!.expectedScoreReduction).toBeGreaterThanOrEqual(recs[i]!.expectedScoreReduction);
    }
  });

  it('computes exact counterfactual reductions that respect category caps', () => {
    const a = risky();
    // Two critical blockers: 22 + 22 = 44 points capped at 40, so fixing one only removes 18.
    const blockerRecs = a.recommendations.filter((r) => r.category === 'blocking_dependency');
    expect(blockerRecs).toHaveLength(2);
    expect(blockerRecs.every((r) => r.expectedScoreReduction === 18)).toBe(true);
    const vulnRec = a.recommendations.find((r) => r.category === 'vulnerability');
    expect(vulnRec?.expectedScoreReduction).toBe(19.6);
    expect(vulnRec?.title).toBe('Patch CVE-2026-5');
  });

  it('carries owners and actionable steps', () => {
    const a = risky();
    const rec = a.recommendations.find((r) => r.title === 'Resolve OPS-1');
    expect(rec?.owner).toBe('Priya');
    expect(rec?.action).toContain('Resolve OPS-1 (assigned to Priya)');
    expect(rec?.effort).toBe('high');
  });
});

describe('issue-level risk attribution', () => {
  it('splits each finding across its related issues so issue contributions never exceed the release score', () => {
    const a = risky();
    const views = ['REL-1', 'REL-2', 'REL-3'].map((k) => buildIssueRiskView(a, k));
    const total = views.reduce((s, v) => s + v.contribution, 0);
    expect(total).toBeLessThanOrEqual(a.score + 0.5);
    const rel1 = views[0]!;
    expect(rel1.blockedBy.map((d) => d.blockerKey)).toEqual(['OPS-1']);
    expect(rel1.components.map((c) => c.name)).toEqual(['core-api']);
    expect(rel1.rank).toBeDefined();
    expect(rel1.findings[0]!.attributedPoints).toBeGreaterThan(0);
  });

  it('reports no contribution for issues outside any finding', () => {
    const a = assessRelease(healthyContext(), { now: NOW });
    const view = buildIssueRiskView(a, 'rel-2');
    expect(view.issueKey).toBe('REL-2');
    expect(view.contribution).toBe(0);
    expect(view.rank).toBeUndefined();
  });
});

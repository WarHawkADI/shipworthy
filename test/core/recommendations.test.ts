import { describe, expect, it } from 'vitest';
import { toBlastRadiusPayload } from '../../src/core/agent-views';
import { assessRelease, refreshAssessment } from '../../src/core/assessment';
import { buildIssueRiskView } from '../../src/core/issue-risk';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { toAgentPayload } from '../../src/core/report';
import { computePathToGo, matchFindings, projectionInput, projectOutcome } from '../../src/core/what-if';
import { blocker, component, coverageAll, healthyContext, issue, NOW, pullRequest, runbook, vulnerability } from '../fixtures/context';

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

describe('what-if projections', () => {
  it('projects the path to Go by re-scoring every step, so caps are respected', () => {
    const a = risky();
    const [first, second] = a.recommendations;
    expect([first?.title, second?.title].sort()).toEqual(['Resolve OPS-1', 'Resolve OPS-2']);
    // Each blocker alone removes 18 of the capped 40 points, but fixing both removes all 40.
    expect(first?.projectedAfter).toMatchObject({ score: a.score - 18, status: 'NO_GO', remainingGates: 1 });
    expect(second?.projectedAfter?.score).toBe(a.score - 40);
    expect(second?.projectedAfter?.remainingGates).toBe(0);
    expect(second?.projectedAfter?.status).not.toBe('NO_GO');
    const scores = a.recommendations.map((r) => r.projectedAfter?.score ?? 0);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
    expect(scores.at(-1)).toBe(0);
  });

  it('reproduces the assessment exactly when nothing is resolved', () => {
    const a = risky();
    expect(projectOutcome(projectionInput(a), new Set(), DEFAULT_POLICY)).toMatchObject({
      score: a.score,
      status: a.readiness.status,
      remainingGates: a.gatingFingerprints.length,
    });
  });

  it('matches references by finding id, plan step id or primary entity key, and reports the rest', () => {
    const a = risky();
    const vulnerabilityId = a.findings.find((f) => f.kind === 'open_vulnerability')?.fingerprint;
    const { matches, unmatched } = matchFindings(a.findings, ['ops-1', 'rec-open_blocker:OPS-2', 'CVE-2026-5', 'nothing-here']);
    expect(matches.map((m) => [m.reference, m.findings.map((f) => f.fingerprint)])).toEqual([
      ['ops-1', ['open_blocker:OPS-1']],
      ['rec-open_blocker:OPS-2', ['open_blocker:OPS-2']],
      ['CVE-2026-5', [vulnerabilityId]],
    ]);
    expect(unmatched).toEqual(['nothing-here']);

    const unhealthy = assessRelease(healthyContext({ components: [component('core-api', { health: 'unhealthy', issueKeys: ['REL-1'] })] }), { now: NOW });
    expect(matchFindings(unhealthy.findings, ['CORE-API']).matches[0]?.findings.map((f) => f.kind)).toEqual(['unhealthy_component']);
  });

  it('finds the path to Go beyond the stored projections and lists every step the agent needs', () => {
    // 35 open pull requests: the capped category keeps the score at 24 until only two remain, so Go needs all 35 steps.
    const a = assessRelease(
      healthyContext({ pullRequests: Array.from({ length: 35 }, (_, i) => pullRequest(`${i + 1}`, { status: 'OPEN', issueKeys: ['REL-1'] })) }),
      { now: NOW },
    );
    expect(a.readiness.status).toBe('GO_WITH_CONDITIONS');
    expect(a.recommendations[34]?.projectedAfter).toBeUndefined();
    const path = computePathToGo(projectionInput(a), a.recommendations, a.readiness.status, DEFAULT_POLICY);
    expect([path.stepsToGoWithConditions, path.stepsToGo]).toEqual([0, 35]);

    const payload = toAgentPayload(a, DEFAULT_POLICY);
    expect(payload.pathToGo).toMatchObject({ stepsToGoWithConditions: 0, stepsToGo: 35, note: expect.stringContaining('Only the first 20 steps') });
    expect(payload.remediationPlan).toHaveLength(20);
  });

  it('names the evidence gaps, not the blockers, when fixing every finding cannot reach Go', () => {
    const a = assessRelease(
      healthyContext({ vulnerabilities: [vulnerability('1')], dependencies: [], coverage: coverageAll('complete', { dependencies: 'error' }) }),
      { now: NOW },
    );
    expect(a.readiness.status).toBe('NO_GO');
    const note = toAgentPayload(a, DEFAULT_POLICY).pathToGo.note;
    expect(note).toContain('Required evidence is not fully available');
    expect(note).not.toContain('CVE-2026-1');
  });

  it('asks the agent for fresh evidence rather than fixes when there is nothing to fix', () => {
    const aged = refreshAssessment(assessRelease(healthyContext(), { now: NOW }), new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000), DEFAULT_POLICY);
    expect([aged.readiness.status, aged.recommendations.length]).toEqual(['NEEDS_INVESTIGATION', 0]);
    expect(toAgentPayload(aged, DEFAULT_POLICY).pathToGo.note).toMatch(
      /^There is nothing to fix, but Go needs more evidence: Confidence is \d+%.* Re-assess to collect fresh evidence\.$/,
    );
  });

  it('matches raw references before treating "rec-" as a plan step prefix', () => {
    const a = assessRelease(
      healthyContext({
        release: { ...healthyContext().release, projectKey: 'REC' },
        issues: [issue('REC-1', { components: ['rec-engine'] })],
        dependencies: [blocker('REC-12', 'REC-1')],
        components: [component('rec-engine', { health: 'unhealthy', issueKeys: ['REC-1'] })],
      }),
      { now: NOW },
    );
    const { matches, unmatched } = matchFindings(a.findings, ['REC-12', 'rec-engine', 'rec-open_blocker:REC-12']);
    expect(matches.map((m) => m.findings.map((f) => f.fingerprint))).toEqual([
      ['open_blocker:REC-12'],
      ['unhealthy_component:rec-engine', 'missing_runbook:rec-engine'],
      ['open_blocker:REC-12'],
    ]);
    expect(unmatched).toEqual([]);
  });

  it('keeps a release that lacks required evidence in Needs investigation, even when every finding is fixed', () => {
    const a = assessRelease(healthyContext({ dependencies: [], coverage: coverageAll('complete', { dependencies: 'error' }) }), { now: NOW });
    const everything = new Set(a.findings.map((f) => f.fingerprint));
    expect(projectOutcome(projectionInput(a), everything, DEFAULT_POLICY).status).toBe('NEEDS_INVESTIGATION');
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

  it('stays consistent with its findings when stored evidence lists were trimmed', () => {
    const a = risky();
    const trimmed = { ...a, entities: { ...a.entities, issues: a.entities.issues.slice(0, 1), dependencies: [], pullRequests: [], vulnerabilities: [] } };

    const rel1 = buildIssueRiskView(trimmed, 'REL-1');
    expect(rel1.blockedBy.map((d) => [d.blockerKey, d.blockerAssigneeName])).toEqual([['OPS-1', 'Priya']]);
    expect(rel1.vulnerabilities.map((v) => v.identifier)).toEqual(['CVE-2026-5']);
    expect(buildIssueRiskView(trimmed, 'REL-3').pullRequests.map((p) => p.status)).toEqual(['OPEN']);

    const blast = toBlastRadiusPayload(trimmed, DEFAULT_POLICY).blastRadius;
    expect(blast.summary).toBe('v1.0.0 changes 3 work items across 1 component, with 2 unresolved blocking dependencies.');
    expect(blast.blockingChains.map((c) => c.blocker)).toEqual(['OPS-1', 'OPS-2']);
    expect(blast.unmergedPullRequests).toHaveLength(1);
    expect(blast.openVulnerabilities.map((v) => v.id)).toEqual(['CVE-2026-5']);
    expect(blast.trimmedEvidence).toContain('issues: 1 of 3');
  });
});

import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { toReadinessBrief } from '../../src/core/brief';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { coverageAll, healthyContext, NOW, pullRequest, vulnerability } from '../fixtures/context';
import { createHarness } from '../fixtures/harness';

describe('readiness brief', () => {
  it('summarises the verdict, blockers, path to Go and next steps with the engine numbers', async () => {
    const svc = createHarness().service();
    const { assessment } = await svc.assess('demo', undefined, 'demo-2.4.0');
    const decision = await svc.recordDecision({
      mode: 'demo',
      projectKey: '',
      releaseId: 'demo-2.4.0',
      decision: 'GO',
      justification: 'Hotfix approved by the CTO.',
      channel: 'jira-ui',
    });
    const lines = toReadinessBrief(assessment, DEFAULT_POLICY, { decision }).split('\n');

    expect(lines.slice(0, 2)).toEqual(['**Release readiness: v2.4.0 (PAY) is No-Go**', '']);
    expect(lines[2]).toMatch(/^Risk 91\/100 \(Critical\) · confidence 100% \(high\) · evidence coverage 100% · assessed \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
    expect(lines).toContain('_Demo workspace: synthetic data, not read from this site._');
    expect(lines).toContain(assessment.readiness.headline);
    expect(lines).toContain('- PAY-231 is blocking 1 issue in this release');
    expect(lines).toContain(
      '**Path to Go:** Steps 1–3 reach Go with conditions (projected risk 23); steps 1–5 reach Go (projected risk 5).',
    );
    expect(lines).toContain('2. Resolve PAY-231 (owner: Priya Natarajan): −18 pts → 45, No-Go');
    expect(lines).toContain('3. Resolve PLAT-88 (owner: Marco Silva): −18 pts → 23, Go with conditions');
    expect(lines.filter((l) => /^\d+\. /.test(l))).toHaveLength(5);
    expect(lines).toContain('…and 2 more steps in Release Gatekeeper.');
    expect(lines.find((l) => l.startsWith('**Latest decision:**'))).toMatch(
      /^\*\*Latest decision:\*\* Go by .+ on .+ UTC, overriding the engine recommendation\. “Hotfix approved by the CTO\.”$/,
    );
    expect(lines.at(-1)).toContain(`assessment ${assessment.assessmentId}`);
  });

  it('counts the steps to Go for a release that is Go with conditions', () => {
    const assessment = assessRelease(
      healthyContext({ pullRequests: Array.from({ length: 12 }, (_, i) => pullRequest(`${i + 1}`, { status: 'OPEN', issueKeys: ['REL-1'] })) }),
      { now: NOW },
    );
    expect(assessment.readiness.status).toBe('GO_WITH_CONDITIONS');
    const brief = toReadinessBrief(assessment, DEFAULT_POLICY);
    expect(brief).toContain('**Path to Go:** Steps 1–12 reach Go (projected risk 0).');
    expect(brief.split('\n').filter((l) => /^\d+\. /.test(l))).toHaveLength(10);
    expect(brief).toContain('…and 2 more steps in Release Gatekeeper.');
  });

  it('names missing evidence instead of a path when fixing everything cannot reach Go, and omits the path when already Go', () => {
    const gaps = assessRelease(
      healthyContext({ vulnerabilities: [vulnerability('1')], dependencies: [], coverage: coverageAll('complete', { dependencies: 'error' }) }),
      { now: NOW },
    );
    expect(toReadinessBrief(gaps, DEFAULT_POLICY)).toContain(
      '**Path to Go:** Fixing every finding does not reach Go, because evidence is missing: Required evidence is not fully available',
    );

    const go = assessRelease(
      healthyContext({ release: { ...healthyContext().release, name: 'v3 [hotfix]', url: 'https://example.atlassian.net/projects/REL/versions/7' } }),
      { now: NOW },
    );
    expect(go.readiness.status).toBe('GO');
    const brief = toReadinessBrief(go, DEFAULT_POLICY);
    expect(brief).not.toContain('Path to Go');
    expect(brief.split('\n')[0]).toBe('**Release readiness: [v3 \\[hotfix\\]](https://example.atlassian.net/projects/REL/versions/7) (REL) is Go**');
    expect(brief).not.toContain('Demo workspace');
  });
});

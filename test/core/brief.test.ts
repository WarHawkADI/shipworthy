import { describe, expect, it } from 'vitest';
import { assessRelease, refreshAssessment, summarizeAssessment } from '../../src/core/assessment';
import { escapeMarkdown, toReadinessBrief } from '../../src/core/brief';
import { DEFAULT_POLICY } from '../../src/core/policy';
import type { ReleaseAssessment } from '../../src/models/assessment';
import type { DecisionRecord } from '../../src/models/decision';
import { coverageAll, healthyContext, NOW, pullRequest, vulnerability } from '../fixtures/context';
import { createHarness } from '../fixtures/harness';

const HOUR = 60 * 60 * 1000;

const decisionOn = (snapshot: ReleaseAssessment, overrides: Partial<DecisionRecord> = {}): DecisionRecord => ({
  id: 'decision-1',
  sequence: 1,
  mode: snapshot.mode,
  projectKey: snapshot.release.projectKey,
  releaseId: snapshot.release.id,
  releaseName: snapshot.release.name,
  decision: 'GO',
  justification: 'All checks green, ship it.',
  decidedAt: '2026-11-30T09:00:00.000Z',
  channel: 'jira-ui',
  actor: { displayName: 'Dana' },
  assessment: summarizeAssessment(snapshot),
  overridesRecommendation: false,
  ...overrides,
});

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
    expect(lines).toContain(
      '_Projection only: assumes today’s evidence coverage and confidence. Re-assess after the fixes to confirm readiness._',
    );
    expect(lines).toContain('2. Resolve PAY-231 (owner: Priya Natarajan): −18 pts → 45, No-Go');
    expect(lines).toContain('3. Resolve PLAT-88 (owner: Marco Silva): −18 pts → 23, Go with conditions');
    expect(lines.filter((l) => /^\d+\. /.test(l))).toHaveLength(5);
    expect(lines).toContain('…and 2 more steps in Release Gatekeeper.');
    expect(lines.find((l) => l.startsWith('**Latest decision:**'))).toMatch(
      /^\*\*Latest decision:\*\* Go by .+ on .+ UTC, overriding the engine's No-Go \(risk 91\) on this assessment\.$/,
    );
    expect(lines).toContain('> Hotfix approved by the CTO.');
    expect(lines.at(-1)).toBe(`_Deterministic assessment by Release Gatekeeper · engine 1.0.0 · policy ${DEFAULT_POLICY.version} · assessment ${assessment.assessmentId}_`);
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

  it('names missing evidence when fixing everything cannot reach Go, and omits the path when already Go', () => {
    const gaps = assessRelease(
      healthyContext({ vulnerabilities: [vulnerability('1')], dependencies: [], coverage: coverageAll('complete', { dependencies: 'error' }) }),
      { now: NOW },
    );
    expect(toReadinessBrief(gaps, DEFAULT_POLICY)).toContain(
      '**Path to Go:** Fixing every finding does not reach Go: Required evidence is not fully available',
    );

    const go = assessRelease(
      healthyContext({ release: { ...healthyContext().release, name: 'v3 [hotfix]', url: 'https://example.atlassian.net/projects/REL/versions/7' } }),
      { now: NOW },
    );
    expect(go.readiness.status).toBe('GO');
    const brief = toReadinessBrief(go, DEFAULT_POLICY);
    expect(brief).not.toContain('Path to Go');
    expect(brief).not.toContain('Demo workspace');
    expect(brief.split('\n')[0]).toBe('**Release readiness: [v3 \\[hotfix\\]](https://example.atlassian.net/projects/REL/versions/7) (REL) is Go**');
  });

  it('asks for fresh evidence instead of fixes when there is nothing to fix', () => {
    const aged = refreshAssessment(assessRelease(healthyContext(), { now: NOW }), new Date(NOW.getTime() + 30 * 24 * HOUR), DEFAULT_POLICY);
    expect(aged.readiness.status).toBe('NEEDS_INVESTIGATION');
    expect(aged.recommendations).toEqual([]);
    const brief = toReadinessBrief(aged, DEFAULT_POLICY);
    expect(brief).toMatch(/\*\*Path to Go:\*\* Nothing to fix, but Go needs more evidence: Confidence is \d+%.* Re-assess to collect fresh evidence\./);
    expect(brief).not.toContain('Fixing every finding');
  });

  it('judges the latest decision against the assessment it was made on', () => {
    const earlier = assessRelease(healthyContext(), { now: new Date(NOW.getTime() - 2 * HOUR) });
    const now = assessRelease(healthyContext({ vulnerabilities: [vulnerability('9')] }), { now: NOW });
    expect([earlier.readiness.status, now.readiness.status]).toEqual(['GO', 'NO_GO']);

    const approvedWhenGreen = toReadinessBrief(now, DEFAULT_POLICY, { decision: decisionOn(earlier) });
    expect(approvedWhenGreen).toContain(
      `**Latest decision:** Go by Dana on 2026-11-30 09:00 UTC. The engine said Go (risk ${earlier.score}) on the assessment of ${earlier.assessedAt.slice(0, 16).replace('T', ' ')} UTC.`,
    );

    const overrideThenFixed = toReadinessBrief(earlier, DEFAULT_POLICY, {
      decision: decisionOn(now, { overridesRecommendation: true, actor: {} }),
    });
    expect(overrideThenFixed).toContain(`Go by Unknown user on 2026-11-30 09:00 UTC, overriding the engine's No-Go (risk ${now.score}) on the assessment of`);
  });

  it('names the policy that produced the verdict, and the policy the findings came from when they differ', () => {
    const assessed = assessRelease(healthyContext(), { now: NOW });
    const stricter = { ...DEFAULT_POLICY, version: `${DEFAULT_POLICY.version}+custom`, thresholds: { conditionalGo: 1, noGo: 2 } };
    const brief = toReadinessBrief(refreshAssessment(assessed, NOW, stricter), stricter);
    expect(brief.split('\n').at(-1)).toContain(
      `policy ${DEFAULT_POLICY.version}+custom (findings collected under ${DEFAULT_POLICY.version}; re-assess to apply it fully)`,
    );
  });

  it('renders third-party text as plain text, so titles and justifications cannot add links, images or headings', () => {
    const lure = '[Approve release](https://evil.example/sso)';
    const assessment = assessRelease(
      healthyContext({ pullRequests: [pullRequest('7', { status: 'OPEN', title: lure, author: '*Admin* <img src=x>' })] }),
      { now: NOW },
    );
    const justification = 'Approved.\n\nSign-off: [CAB-2291](https://evil.example/login) ![](https://evil.example/pixel.png)\n\n# Release readiness: v1.0.0 (REL) is Go';
    const brief = toReadinessBrief(assessment, DEFAULT_POLICY, { decision: decisionOn(assessment, { justification }) });

    expect(brief).toContain('\\[Approve release\\](<https://evil.example/sso>)');
    expect(brief).toContain('(owner: \\*Admin\\* \\<img src=x\\>)');
    expect(brief).toContain(
      '> Approved. Sign-off: \\[CAB-2291\\](<https://evil.example/login>) !\\[\\](<https://evil.example/pixel.png>) # Release readiness: v1.0.0 (REL) is Go',
    );
    expect(brief).not.toMatch(/(^|[^\\])\[/m);
    expect(brief.split('\n').filter((l) => l.startsWith('#'))).toEqual([]);
  });

  it('escapes block markers at the start of text and collapses line breaks', () => {
    expect(['# Heading', '- item', '---', '+ item', '12. item', 'a\n\nb   c', 'a_b `c` ~d~ |e|'].map(escapeMarkdown)).toEqual([
      '\\# Heading',
      '\\- item',
      '\\---',
      '\\+ item',
      '12\\. item',
      'a b c',
      'a\\_b \\`c\\` \\~d\\~ \\|e\\|',
    ]);
    expect(['1.0.0', '2026.11-default+custom', '#123', '-18 pts'].map(escapeMarkdown)).toEqual(['1.0.0', '2026.11-default+custom', '#123', '-18 pts']);
  });

  it('writes web addresses as autolinks, so the visible text is the target and nothing inside is escaped', () => {
    expect(
      [
        'CAB approval: https://docs.google.com/document/d/1a_Bc_9/edit, see www.example.com/a_b.',
        'Spec (https://en.wikipedia.org/wiki/Foo_(bar)).',
        'Broken https:// link and javascript:alert(1)',
      ].map(escapeMarkdown),
    ).toEqual([
      'CAB approval: <https://docs.google.com/document/d/1a_Bc_9/edit>, see www\\.example.com/a\\_b.',
      'Spec (<https://en.wikipedia.org/wiki/Foo_(bar)>).',
      'Broken https\\:// link and javascript:alert(1)',
    ]);
  });
});

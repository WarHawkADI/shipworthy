import { describe, expect, it } from 'vitest';
import { toRunbookPayload } from '../../src/core/agent-views';
import { assessRelease, refreshAssessment } from '../../src/core/assessment';
import { computeDelta } from '../../src/core/delta';
import type { DraftFinding } from '../../src/core/findings';
import { DEFAULT_POLICY, resolvePolicy, riskLevelFor, validatePolicy } from '../../src/core/policy';
import { rawScore, scoreFindings } from '../../src/core/scoring';
import { blocker, component, coverageAll, daysAgo, deployment, healthyContext, issue, NOW, pullRequest, runbook, vulnerability } from '../fixtures/context';

const assess = (ctx = healthyContext()) => assessRelease(ctx, { now: NOW });

describe('default policy', () => {
  it('names a customised policy after its content, and keeps the default version for default settings', () => {
    const relaxed = resolvePolicy({ documentation: { staleAfterDays: 365 } });
    const strict = resolvePolicy({ documentation: { staleAfterDays: 30 }, thresholds: { conditionalGo: 5 } });
    expect(relaxed.version).toMatch(new RegExp(`^${DEFAULT_POLICY.version.replace(/\./g, '\\.')}\\+custom\\.[0-9a-f]{8}$`));
    expect(strict.version).not.toBe(relaxed.version);
    expect(resolvePolicy({ documentation: { staleAfterDays: 365 } }).version).toBe(relaxed.version);
    expect(resolvePolicy({ thresholds: { conditionalGo: 20, noGo: 60 }, documentation: { staleAfterDays: 90 } })).toBe(DEFAULT_POLICY);
  });

  it('is internally consistent', () => {
    expect(validatePolicy(DEFAULT_POLICY)).toEqual([]);
  });

  it.each([
    [0, 'low'],
    [19, 'low'],
    [20, 'moderate'],
    [39, 'moderate'],
    [40, 'elevated'],
    [59, 'elevated'],
    [60, 'high'],
    [79, 'high'],
    [80, 'critical'],
    [100, 'critical'],
  ])('maps score %i to %s', (score, level) => {
    expect(riskLevelFor(score, DEFAULT_POLICY)).toBe(level);
  });
});

describe('scoring scenarios', () => {
  it('1. a critical vulnerability gates the release (No-Go) and adds weight x multiplier points', () => {
    const a = assess(healthyContext({ vulnerabilities: [vulnerability('31337')] }));
    const finding = a.findings.find((f) => f.kind === 'open_vulnerability');
    expect(finding?.severity).toBe('critical');
    expect(finding?.gating).toBe(true);
    expect(finding?.points).toBe(28);
    expect(a.score).toBe(28);
    expect(a.readiness.status).toBe('NO_GO');
    expect(a.gatingFingerprints).toContain('open_vulnerability:cve-2026-31337');
  });

  it('2. open blocking issues gate the release, and the category cap limits their points', () => {
    const a = assess(
      healthyContext({
        issues: [
          issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate' }),
          issue('REL-2', { status: 'In Progress', statusCategory: 'indeterminate' }),
          issue('REL-3'),
        ],
        dependencies: [blocker('OPS-1', 'REL-1'), blocker('OPS-2', 'REL-2')],
      }),
    );
    const blockers = a.findings.filter((f) => f.kind === 'open_blocker');
    expect(blockers).toHaveLength(2);
    expect(blockers.every((f) => f.gating && f.severity === 'critical')).toBe(true);
    const category = a.breakdown.categories.find((c) => c.category === 'blocking_dependency');
    expect(category?.rawPoints).toBe(44);
    expect(category?.cappedPoints).toBe(40);
    expect(category?.capApplied).toBe(true);
    // Blocked issues are explained by their blockers, so they are not double-counted as unfinished scope.
    expect(a.findings.some((f) => f.kind === 'unresolved_scope')).toBe(false);
    expect(a.score).toBe(40);
    expect(a.readiness.status).toBe('NO_GO');
  });

  it('3. multiple unresolved risks add up, are clamped at 100, and contributions sum to the score', () => {
    const a = assess(
      healthyContext({
        issues: [issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate' }), issue('REL-2'), issue('REL-3')],
        dependencies: [blocker('OPS-1', 'REL-1'), blocker('OPS-2', 'REL-2')],
        vulnerabilities: [vulnerability('1'), vulnerability('2')],
        deployments: [deployment('9', { environment: 'Production', environmentType: 'production', state: 'FAILED' })],
        pullRequests: [pullRequest('1', { status: 'OPEN' }), pullRequest('2', { status: 'DRAFT' })],
        components: [component('core-api', { health: 'unhealthy', issueKeys: ['REL-1'] })],
      }),
    );
    expect(a.breakdown.rawTotal).toBeGreaterThan(100);
    expect(a.breakdown.clamped).toBe(true);
    expect(a.score).toBe(100);
    expect(a.riskLevel).toBe('critical');
    const sum = a.findings.reduce((s, f) => s + f.contribution, 0);
    expect(Math.abs(sum - a.score)).toBeLessThan(0.5);
    expect(a.readiness.status).toBe('NO_GO');
  });

  it('4. missing evidence forces Needs investigation even when the score is low', () => {
    const a = assess(
      healthyContext({
        pullRequests: [],
        deployments: [],
        vulnerabilities: [],
        builds: [],
        coverage: coverageAll('complete', {
          pullRequests: 'not_configured',
          deployments: 'unavailable',
          vulnerabilities: 'error',
          builds: 'not_configured',
        }),
      }),
    );
    expect(a.score).toBe(10);
    expect(a.score).toBeLessThan(DEFAULT_POLICY.thresholds.conditionalGo);
    expect(a.coverage.percent).toBe(53);
    expect(a.confidence.score).toBe(53);
    expect(a.readiness.status).toBe('NEEDS_INVESTIGATION');
    expect(a.findings.filter((f) => f.kind === 'evidence_unavailable')).toHaveLength(4);
  });

  it('4b. an empty release is never treated as safe', () => {
    const a = assess(
      healthyContext({ issues: [], dependencies: [], components: [], coverage: coverageAll('complete', { issues: 'empty', dependencies: 'empty' }) }),
    );
    expect(a.findings.some((f) => f.kind === 'empty_release')).toBe(true);
    expect(a.readiness.status).toBe('NEEDS_INVESTIGATION');
  });

  it('5. a release with healthy, fully evidenced dependencies is Go', () => {
    const a = assess();
    expect(a.score).toBe(0);
    expect(a.findings).toEqual([]);
    expect(a.confidence.score).toBe(100);
    expect(a.readiness.status).toBe('GO');
  });

  it('6. remediation lowers the score and the delta explains exactly what changed', () => {
    const before = assess(healthyContext({ vulnerabilities: [vulnerability('31337')], pullRequests: [pullRequest('7', { status: 'OPEN' })] }));
    const after = assess(
      healthyContext({ vulnerabilities: [vulnerability('31337', { status: 'CLOSED' })], pullRequests: [pullRequest('7', { status: 'OPEN' })] }),
    );
    expect(before.score).toBe(36);
    expect(before.readiness.status).toBe('NO_GO');
    expect(after.score).toBe(8);
    expect(after.readiness.status).toBe('GO_WITH_CONDITIONS');
    const delta = computeDelta(before, after);
    expect(delta.scoreChange).toBe(-28);
    expect(delta.resolved.map((r) => r.fingerprint)).toEqual(['open_vulnerability:cve-2026-31337']);
    expect(delta.introduced).toEqual([]);
    expect(delta.explanation[0]).toBe('Risk score decreased from 36 to 8 (-28).');
    expect(delta.explanation).toContain('Recommendation changed from No-Go to Go with conditions.');
  });
});

describe('determinism and duplicate handling', () => {
  it('produces identical results regardless of input order', () => {
    const ctx = healthyContext({
      issues: [issue('REL-3'), issue('REL-1', { status: 'To Do', statusCategory: 'new' }), issue('REL-2')],
      vulnerabilities: [vulnerability('2', { severity: 'high' }), vulnerability('1')],
      pullRequests: [pullRequest('2', { status: 'OPEN' }), pullRequest('1', { status: 'OPEN' })],
    });
    const shuffled = {
      ...ctx,
      issues: [...ctx.issues].reverse(),
      vulnerabilities: [...ctx.vulnerabilities].reverse(),
      pullRequests: [...ctx.pullRequests].reverse(),
      coverage: [...ctx.coverage].reverse(),
    };
    const a = assess(ctx);
    const b = assess(shuffled);
    expect(b.score).toBe(a.score);
    expect(b.inputDigest).toBe(a.inputDigest);
    expect(b.findings.map((f) => f.fingerprint)).toEqual(a.findings.map((f) => f.fingerprint));
    expect(b.recommendations).toEqual(a.recommendations);
  });

  it('counts the same vulnerability reported by two sources once, keeping the worst severity', () => {
    const a = assess(
      healthyContext({
        vulnerabilities: [
          vulnerability('a', { identifier: 'CVE-2026-0001', severity: 'high' }),
          vulnerability('b', { identifier: 'CVE-2026-0001', severity: 'critical', provenance: { source: 'demo', fetchedAt: NOW.toISOString() } }),
        ],
      }),
    );
    const vulns = a.findings.filter((f) => f.kind === 'open_vulnerability');
    expect(vulns).toHaveLength(1);
    expect(vulns[0]?.severity).toBe('critical');
    expect(vulns[0]?.points).toBe(28);
  });

  it('merges duplicate issues and keeps the most recently updated copy', () => {
    const a = assess(
      healthyContext({
        issues: [
          issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate', updated: daysAgo(5) }),
          issue('rel-1', { status: 'Done', statusCategory: 'done', updated: daysAgo(1) }),
        ],
      }),
    );
    expect(a.stats.issueCount).toBe(1);
    expect(a.entities.issues[0]?.status).toBe('Done');
  });

  it('only scores the latest deployment per pipeline and environment', () => {
    const recovered = assess(
      healthyContext({
        deployments: [deployment('1', { state: 'FAILED', lastUpdated: daysAgo(2) }), deployment('2', { state: 'SUCCESSFUL', lastUpdated: daysAgo(1) })],
      }),
    );
    expect(recovered.findings.some((f) => f.kind === 'failed_deployment')).toBe(false);
    const broken = assess(healthyContext({ deployments: [deployment('3', { environment: 'Production', environmentType: 'production', state: 'ROLLED_BACK' })] }));
    const failed = broken.findings.find((f) => f.kind === 'failed_deployment');
    expect(failed?.severity).toBe('critical');
    expect(failed?.gating).toBe(true);
  });
});

describe('score mechanics', () => {
  const draft = (category: DraftFinding['category'], severity: DraftFinding['severity'], n: number): DraftFinding => ({
    fingerprint: `${category}:${n}`,
    kind: 'open_dependency',
    category,
    severity,
    title: 't',
    discovered: 'd',
    whyItMatters: 'w',
    nextStep: 'n',
    entities: [],
    relatedIssueKeys: [],
    sources: [],
  });

  it('applies severity multipliers', () => {
    const { findings } = scoreFindings([draft('unmerged_pull_request', 'medium', 1)], DEFAULT_POLICY);
    expect(findings[0]?.points).toBe(4.8);
  });

  it('caps a category and scales each contribution proportionally', () => {
    const drafts = [1, 2, 3].map((n) => draft('unmerged_pull_request', 'critical', n));
    const { findings, breakdown } = scoreFindings(drafts, DEFAULT_POLICY);
    expect(breakdown.categories.find((c) => c.category === 'unmerged_pull_request')?.cappedPoints).toBe(24);
    expect(findings.every((f) => f.contribution === 8)).toBe(true);
    expect(rawScore(drafts, DEFAULT_POLICY)).toBe(24);
  });

  it('gives info-level findings zero points', () => {
    const { findings, breakdown } = scoreFindings([draft('missing_evidence', 'info', 1)], DEFAULT_POLICY);
    expect(findings[0]?.points).toBe(0);
    expect(breakdown.score).toBe(0);
  });
});

describe('time-dependent re-evaluation', () => {
  it('a cached Go assessment loses confidence with age and eventually needs investigation', () => {
    const fresh = assess();
    expect(fresh.readiness.status).toBe('GO');
    const hours = refreshAssessment(fresh, new Date(NOW.getTime() + 2 * 3600 * 1000));
    expect(hours.confidence.score).toBe(90);
    const old = refreshAssessment(fresh, new Date(NOW.getTime() + 8 * 24 * 3600 * 1000));
    expect(old.confidence.score).toBe(50);
    expect(old.freshness.status).toBe('stale');
    expect(old.readiness.status).toBe('NEEDS_INVESTIGATION');
    expect(old.score).toBe(fresh.score);
  });
});

describe('documentation rules', () => {
  it('flags stale runbooks and missing runbooks per component', () => {
    const a = assess(
      healthyContext({
        issues: [issue('REL-1', { components: ['core-api', 'billing'] })],
        components: [component('core-api'), component('billing')],
        documents: [runbook('rb-core', ['core-api'], 200)],
      }),
    );
    expect(a.findings.find((f) => f.kind === 'stale_runbook')?.severity).toBe('medium');
    expect(a.findings.find((f) => f.kind === 'missing_runbook')?.entities[0]?.key).toBe('billing');
  });

  it('does not judge documentation when the documentation source could not be checked', () => {
    const a = assess(healthyContext({ documents: [], coverage: coverageAll('complete', { documentation: 'not_configured' }) }));
    expect(a.findings.some((f) => f.kind === 'missing_runbook')).toBe(false);
    expect(a.findings.some((f) => f.fingerprint === 'evidence_unavailable:documentation')).toBe(true);
  });
});

describe('runbook freshness report (check_runbook_freshness)', () => {
  it('does not pass a release without components when no release runbook exists', () => {
    const a = assess(healthyContext({ issues: [issue('REL-1', { components: [] })], components: [], documents: [] }));
    const report = toRunbookPayload(a, 90);
    expect(report.status).toBe('ISSUES_FOUND');
    expect(report.releaseRunbookMissing).toBe(true);
    expect(report.verdict).toContain('no release runbook');
  });

  it('reports an unknown component instead of passing it', () => {
    const report = toRunbookPayload(assess(), 90, 'core-apii');
    expect(report.status).toBe('COMPONENT_NOT_IN_RELEASE');
    expect(report.verdict).toContain('Components in scope: core-api');
  });

  it('does not deny or pass components when only some work items could be read', () => {
    const partial = assess(healthyContext({ coverage: coverageAll('complete', { issues: 'partial' }) }));
    expect(toRunbookPayload(partial, 90, 'billing')).toMatchObject({ status: 'UNVERIFIED', verdict: expect.stringContaining('not all work items') });
    expect(toRunbookPayload(partial, 90).status).toBe('UNVERIFIED');
    expect(toRunbookPayload(partial, 90, 'core-api').status).toBe('PASS');

    const unread = assess(healthyContext({ issues: [], dependencies: [], documents: [], coverage: coverageAll('complete', { issues: 'error' }) }));
    expect(unread.findings.some((f) => f.fingerprint.startsWith('missing_runbook:release'))).toBe(false);
  });

  it('finds a stale runbook for a component even when stored document lists were trimmed', () => {
    const a = assess(healthyContext({ documents: [runbook('rb-core', ['core-api'], 200)] }));
    const report = toRunbookPayload({ ...a, entities: { ...a.entities, documents: [] } }, 90, 'core-api');
    expect(report.status).toBe('ISSUES_FOUND');
    expect(report.findings.map((f) => f.title)).toEqual(['Runbook “Runbook rb-core” is stale']);
  });
});

describe('ownership rules', () => {
  it('flags components without an owner, unless the owner could not be read', () => {
    const unowned = assess(healthyContext({ components: [component('core-api', { ownerName: undefined })] }));
    expect(unowned.findings.some((f) => f.kind === 'unowned_component')).toBe(true);
    const unknown = assess(healthyContext({ components: [component('core-api', { ownerName: undefined, ownerUnknown: true })] }));
    expect(unknown.findings.some((f) => f.kind === 'unowned_component')).toBe(false);
  });
});

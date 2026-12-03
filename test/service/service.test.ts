import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/security/errors';
import { ValidationError } from '../../src/security/validation';
import { StaticAccessControl } from '../../src/security/access';
import type { ContextProvider } from '../../src/integrations/types';
import type { ReleaseContext } from '../../src/models/evidence';
import { blocker, coverageAll, healthyContext, issue } from '../fixtures/context';
import { createHarness } from '../fixtures/harness';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { projectionInput, projectOutcome } from '../../src/core/what-if';

const ALL_V240_PATCHES = [
  'v240-resolve-pay-231',
  'v240-resolve-plat-88',
  'v240-patch-cve',
  'v240-merge-pr-482',
  'v240-restore-ledger',
  'v240-refresh-runbook',
  'v240-finish-scope',
];

describe('demo workspace (seeded releases)', () => {
  it('assesses v2.4.0 as No-Go and v2.5.0 as Go', async () => {
    const svc = createHarness().service();
    const risky = await svc.assess('demo', undefined, 'demo-2.4.0');
    expect(risky.assessment.mode).toBe('demo');
    expect(risky.assessment.readiness.status).toBe('NO_GO');
    expect(risky.assessment.score).toBe(91);
    expect(risky.assessment.stats).toMatchObject({ openBlockers: 2, openPullRequests: 1, criticalVulnerabilities: 1, unhealthyComponents: 1, staleRunbooks: 1 });
    expect(risky.assessment.findings.every((f) => f.sources.every((s) => s.source === 'demo'))).toBe(true);

    const ready = await svc.assess('demo', undefined, 'demo-2.5.0');
    expect(ready.assessment.readiness.status).toBe('GO');
    expect(ready.assessment.confidence.score).toBe(100);
  });

  it('demonstrates remediation: every simulated fix lowers the score until the release is Go', async () => {
    const svc = createHarness().service();
    let previous = (await svc.assess('demo', undefined, 'demo-2.4.0')).assessment.score;
    let last;
    for (const patch of ALL_V240_PATCHES) {
      last = await svc.applyDemoPatch(patch);
      expect(last.assessment.score).toBeLessThanOrEqual(previous);
      expect(last.assessment.delta).toBeDefined();
      previous = last.assessment.score;
    }
    expect(last?.assessment.score).toBe(0);
    expect(last?.assessment.readiness.status).toBe('GO');
    expect(last?.history.length).toBe(ALL_V240_PATCHES.length + 1);
  });

  it('reuses a recent assessment unless fresh evidence is forced, and throttles rapid re-assessment', async () => {
    const h = createHarness();
    const svc = h.service();
    const first = await svc.assess('demo', undefined, 'demo-2.4.0');
    expect(first.fromCache).toBe(false);
    h.clock.advance(5_000);
    expect((await svc.assess('demo', undefined, 'demo-2.4.0', { maxAgeMinutes: 15 })).fromCache).toBe(true);
    expect((await svc.assess('demo', undefined, 'demo-2.4.0', { force: true, throttle: true })).fromCache).toBe(true);
    h.clock.advance(20_000);
    expect((await svc.assess('demo', undefined, 'demo-2.4.0', { force: true, throttle: true })).fromCache).toBe(false);
  });

  it('resolves agent release references by name or id', async () => {
    const svc = createHarness().service();
    for (const ref of ['v2.4.0', '2.4.0', 'V2.4.0', 'demo-2.4.0']) {
      expect((await svc.resolveReleaseRef('demo', undefined, ref)).id).toBe('demo-2.4.0');
    }
    const error = await svc.resolveReleaseRef('demo', undefined, 'v9.9.9').catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.hint).toContain('v2.4.0');
  });

  it('explains issue-level risk for a demo work item', async () => {
    const svc = createHarness().service();
    const risk = await svc.issueRisk('demo', 'PAY-201', { assessIfMissing: true });
    expect(risk.view?.issueKey).toBe('PAY-201');
    expect(risk.view?.rank).toBe(1);
    expect(risk.view?.blockedBy.map((d) => d.blockerKey)).toContain('PAY-231');
    await expect(svc.issueRisk('demo', 'PAY-999')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reset clears simulated fixes, demo assessments and demo decisions', async () => {
    const svc = createHarness().service();
    await svc.applyDemoPatch('v240-patch-cve');
    await svc.recordDecision({ mode: 'demo', projectKey: '', releaseId: 'demo-2.4.0', decision: 'NO_GO', justification: 'Rehearsal of the demo flow.', channel: 'jira-ui' });
    await svc.resetDemo();
    expect(await svc.demoState.getAppliedPatches()).toEqual([]);
    expect(await svc.listDecisions('demo', undefined, 'demo-2.4.0')).toEqual([]);
    expect(await svc.cachedAssessment('demo', undefined, 'demo-2.4.0')).toBeUndefined();
  });
});

describe('Go/No-Go decisions', () => {
  it('records an auditable decision with actor, timestamp and assessment snapshot', async () => {
    const svc = createHarness().service({ accountId: 'acc-42' });
    const record = await svc.recordDecision({
      mode: 'demo',
      projectKey: '',
      releaseId: 'demo-2.4.0',
      decision: 'NO_GO',
      justification: '  Critical CVE still open.  ',
      channel: 'jira-ui',
    });
    expect(record).toMatchObject({ sequence: 1, decision: 'NO_GO', justification: 'Critical CVE still open.', actor: { accountId: 'acc-42', displayName: 'Test User' } });
    expect(record.assessment).toMatchObject({ status: 'NO_GO', score: 91 });
    expect(record.overridesRecommendation).toBe(false);
    // The snapshot holds aggregates only, never entity titles.
    expect(JSON.stringify(record.assessment)).not.toContain('json-parse-lite');
  });

  it('flags a Go that overrides a No-Go recommendation', async () => {
    const svc = createHarness().service();
    const record = await svc.recordDecision({ mode: 'demo', projectKey: '', releaseId: 'demo-2.4.0', decision: 'GO', justification: 'Hotfix approved by the CTO.', channel: 'agent-action' });
    expect(record.overridesRecommendation).toBe(true);
    expect(record.channel).toBe('agent-action');
  });

  it('rejects a decision when the reviewed assessment is no longer current', async () => {
    const svc = createHarness().service();
    const reviewed = await svc.assess('demo', undefined, 'demo-2.4.0');
    await svc.applyDemoPatch('v240-patch-cve');

    await expect(
      svc.recordDecision({
        mode: 'demo',
        projectKey: '',
        releaseId: 'demo-2.4.0',
        decision: 'GO',
        justification: 'The CVE was remediated and checked.',
        channel: 'jira-ui',
        expectedAssessmentId: reviewed.assessment.assessmentId,
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await svc.listDecisions('demo', undefined, 'demo-2.4.0')).toEqual([]);

    const refreshed = await svc.cachedAssessment('demo', undefined, 'demo-2.4.0');
    const record = await svc.recordDecision({
      mode: 'demo',
      projectKey: '',
      releaseId: 'demo-2.4.0',
      decision: 'NO_GO',
      justification: 'Other release blockers remain unresolved.',
      channel: 'jira-ui',
      expectedAssessmentId: refreshed?.assessment.assessmentId,
    });
    expect(record.assessment.assessmentId).toBe(refreshed?.assessment.assessmentId);
  });

  it('rejects short justifications', async () => {
    const svc = createHarness().service();
    await expect(svc.recordDecision({ mode: 'demo', projectKey: '', releaseId: 'demo-2.4.0', decision: 'GO', justification: 'ok', channel: 'jira-ui' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('enforces the Jira project permission for live releases', async () => {
    const live = (): ContextProvider => ({
      mode: 'live',
      listReleases: async () => [healthyContext().release],
      getRelease: async () => healthyContext().release,
      collect: async () => healthyContext(),
      findIssueReleases: async () => undefined,
    });
    const h = createHarness();
    const denied = h.service({ live, access: new StaticAccessControl({ canRecord: false }) });
    await expect(
      denied.recordDecision({ mode: 'live', projectKey: 'REL', releaseId: '10001', decision: 'GO', justification: 'Looks good to me.', channel: 'jira-ui' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const allowed = h.service({ live });
    const record = await allowed.recordDecision({ mode: 'live', projectKey: 'REL', releaseId: '10001', decision: 'GO', justification: 'Looks good to me.', channel: 'jira-ui' });
    expect(record.mode).toBe('live');
    expect(record.assessment.status).toBe('GO');
  });
});

/** A live provider whose release scope can change between assessments. */
function changingLiveRelease(initial: ReleaseContext) {
  const state = { context: initial, collects: 0 };
  const live = (): ContextProvider => ({
    mode: 'live',
    listReleases: async () => [state.context.release],
    getRelease: async () => state.context.release,
    collect: async () => {
      state.collects += 1;
      return state.context;
    },
    findIssueReleases: async (key) => ({
      issue: state.context.issues.find((i) => i.key === key) ?? issue(key, { status: 'To Do', statusCategory: 'new' }),
      releases: [state.context.release],
      projectKey: 'REL',
    }),
  });
  return { state, live };
}

describe('issue-level risk against a changing release scope', () => {
  it('re-assesses when the work item joined the release after the cached assessment', async () => {
    const h = createHarness();
    const { state, live } = changingLiveRelease(healthyContext());
    const svc = h.service({ live });
    expect((await svc.assess('live', 'REL', '10001')).assessment.readiness.status).toBe('GO');

    const base = healthyContext();
    state.context = {
      ...base,
      issues: [...base.issues, issue('REL-4', { status: 'To Do', statusCategory: 'new' })],
      dependencies: [...base.dependencies, blocker('OPS-1', 'REL-4')],
    };
    h.clock.advance(30 * 60_000);

    const risk = await svc.issueRisk('live', 'REL-4', { assessIfMissing: true, maxAgeMinutes: 240 });
    expect(state.collects).toBe(2);
    expect(risk.view?.inAssessedScope).toBe(true);
    expect(risk.view?.releaseStatus).toBe('NO_GO');
    expect(risk.view?.contribution).toBeGreaterThan(0);
    expect(risk.view?.blockedBy.map((d) => d.blockerKey)).toEqual(['OPS-1']);
  });

  it('says the risk is unknown, without re-collecting, when the work item is beyond the analysis limit', async () => {
    const h = createHarness();
    const { state, live } = changingLiveRelease(healthyContext({ coverage: coverageAll('complete', { issues: 'partial' }) }));
    const svc = h.service({ live });
    await svc.assess('live', 'REL', '10001');

    const risk = await svc.issueRisk('live', 'REL-777', { assessIfMissing: true, maxAgeMinutes: 240 });
    expect(state.collects).toBe(1);
    expect(risk.view?.inAssessedScope).toBe(false);
    expect(risk.view?.scopeNote).toContain('analysis limit');
    expect(risk.view?.issue?.key).toBe('REL-777');
  });

  it('flags a cached assessment that predates the work item when assessment is not allowed', async () => {
    const h = createHarness();
    const { live } = changingLiveRelease(healthyContext());
    const svc = h.service({ live });
    await svc.assess('live', 'REL', '10001');
    const risk = await svc.issueRisk('live', 'REL-5', { assessIfMissing: false });
    expect(risk.view?.inAssessedScope).toBe(false);
    expect(risk.view?.scopeNote).toContain('Re-assess');
  });
});

describe('settings', () => {
  it('only Jira admins can change the policy, and values are validated', async () => {
    const h = createHarness();
    await expect(h.service({ access: new StaticAccessControl({ admin: false }) }).saveSettings({ noGo: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const admin = h.service();
    await expect(admin.saveSettings({ runbookLabel: 'bad label"' })).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.saveSettings({ conditionalGo: 70, noGo: 50 })).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.saveSettings({ conditionalGo: 60 })).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.saveSettings({ noGo: 10 })).rejects.toBeInstanceOf(ValidationError);
    const saved = await admin.saveSettings({ noGo: 50, conditionalGo: 15, staleAfterDays: 30, decisionPermission: 'ADMINISTER_PROJECTS' });
    expect(saved).toMatchObject({ thresholds: { noGo: 50, conditionalGo: 15 }, staleAfterDays: 30, decisionPermission: 'ADMINISTER_PROJECTS' });
    const policy = await h.service().policy();
    expect(policy.thresholds.noGo).toBe(50);
    expect(policy.version).toContain('+custom');
  });

  it('keeps the default policy version when a save changes no scoring values', async () => {
    const h = createHarness();
    await h.service().saveSettings({ runbookLabel: 'ops-runbook' });
    expect((await h.service().policy()).version).toBe(DEFAULT_POLICY.version);
    await h.service().saveSettings({ staleAfterDays: 30 });
    expect((await h.service().policy()).version).toMatch(/\+custom\.[0-9a-f]{8}$/);
  });

  it('lets admins mark evidence sources the team does not use as optional, and re-assesses under the new policy', async () => {
    const h = createHarness();
    const noDevTools: ReleaseContext = healthyContext({
      pullRequests: [],
      builds: [],
      deployments: [],
      vulnerabilities: [],
      coverage: coverageAll('complete', { pullRequests: 'empty', deployments: 'empty', builds: 'not_configured', vulnerabilities: 'not_configured', components: 'partial' }),
    });
    const live = (): ContextProvider => ({
      mode: 'live',
      listReleases: async () => [noDevTools.release],
      getRelease: async () => noDevTools.release,
      collect: async () => noDevTools,
      findIssueReleases: async () => undefined,
    });
    const admin = h.service({ live });
    const before = await admin.assess('live', 'REL', '10001');
    expect(before.assessment.readiness.status).toBe('NEEDS_INVESTIGATION');

    await expect(admin.saveSettings({ optionalEvidence: ['issues'] })).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.saveSettings({ optionalEvidence: 'builds' })).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.saveSettings({ optionalEvidence: ['builds', 7] })).rejects.toBeInstanceOf(ValidationError);
    const saved = await admin.saveSettings({ optionalEvidence: ['vulnerabilities', 'pullRequests', 'builds', 'deployments', 'builds'] });
    expect(saved.optionalEvidence).toEqual(['pullRequests', 'builds', 'deployments', 'vulnerabilities']);
    // Saving other fields keeps the choice; an empty list clears it.
    expect((await h.service({ live }).saveSettings({ staleAfterDays: 60 })).optionalEvidence).toEqual(saved.optionalEvidence);

    const after = await h.service({ live }).assess('live', 'REL', '10001', { maxAgeMinutes: 60 });
    expect(after.fromCache).toBe(false);
    expect(after.assessment.policyVersion).toBe(after.policy.version);
    expect(after.assessment.readiness.status).toBe('GO');
    expect(after.assessment.coverage.categories.filter((c) => c.waived).map((c) => c.category)).toEqual(['pullRequests', 'builds', 'deployments', 'vulnerabilities']);

    expect((await h.service({ live }).saveSettings({ optionalEvidence: [] })).optionalEvidence).toEqual([]);
    expect((await h.service().policy()).evidence.optionalCategories).toEqual([]);
  });

  it('recreates a cached live provider after evidence-source settings change', async () => {
    const h = createHarness();
    const seenLabels: string[] = [];
    const svc = h.service({
      live: (settings) => {
        seenLabels.push(settings.runbookLabel);
        const context = healthyContext();
        return {
          mode: 'live',
          listReleases: async () => [context.release],
          getRelease: async () => context.release,
          collect: async () => context,
          findIssueReleases: async () => undefined,
        };
      },
    });
    await svc.listReleases('live', 'REL');
    await svc.saveSettings({ runbookLabel: 'ops-runbook' });
    await svc.listReleases('live', 'REL');
    expect(seenLabels).toEqual(['runbook', 'ops-runbook']);
  });

  it('recollects after a policy change instead of combining a new verdict with an old score', async () => {
    const h = createHarness();
    await h.service().assess('demo', undefined, 'demo-2.4.0');
    await h.service().saveSettings({ noGo: 20, conditionalGo: 10 });

    expect(await h.service().cachedAssessment('demo', undefined, 'demo-2.4.0')).toBeUndefined();
    const reopened = await h.service().assess('demo', undefined, 'demo-2.4.0', { maxAgeMinutes: 60 });
    expect(reopened.fromCache).toBe(false);
    expect(reopened.policy.thresholds).toMatchObject({ noGo: 20, conditionalGo: 10 });
    expect(reopened.assessment.policyVersion).toBe(reopened.policy.version);
    expect(reopened.assessment.delta).toBeUndefined();
    const { assessment, policy } = reopened;
    const firstThree = new Set(assessment.recommendations.slice(0, 3).flatMap((r) => r.findingFingerprints));
    // With the startup (default) policy, steps 1-3 would project Go with conditions at 23; the server now says No-Go.
    expect(assessment.recommendations[2]?.projectedAfter).toMatchObject({ score: 23, status: 'NO_GO' });
    expect(projectOutcome(projectionInput(assessment), firstThree, policy)).toMatchObject({ score: 23, status: 'NO_GO' });
  });

  it('does not publish a cached dashboard summary from a different policy version', async () => {
    const h = createHarness();
    await h.service().assess('demo', undefined, 'demo-2.4.0');
    expect((await h.service().listReleases('demo', undefined)).releases.find((r) => r.release.id === 'demo-2.4.0')?.latest).toBeDefined();

    await h.service().saveSettings({ noGo: 50 });
    expect((await h.service().listReleases('demo', undefined)).releases.find((r) => r.release.id === 'demo-2.4.0')?.latest).toBeUndefined();
  });

  it('invalidates cached evidence after the Confluence collection label changes', async () => {
    const h = createHarness();
    const labels: string[] = [];
    const state = { collects: 0 };
    const svc = h.service({
      live: (settings) => {
        labels.push(settings.runbookLabel);
        const context = healthyContext();
        return {
          mode: 'live',
          listReleases: async () => [context.release],
          getRelease: async () => context.release,
          collect: async () => {
            state.collects += 1;
            return context;
          },
          findIssueReleases: async () => undefined,
        };
      },
    });
    await svc.assess('live', 'REL', '10001');
    await svc.saveSettings({ runbookLabel: 'ops-runbook' });

    expect(await svc.cachedAssessment('live', 'REL', '10001')).toBeUndefined();
    const next = await svc.assess('live', 'REL', '10001', { maxAgeMinutes: 60 });
    expect(next.fromCache).toBe(false);
    expect(state.collects).toBe(2);
    expect(labels).toEqual(['runbook', 'ops-runbook']);
  });

  it('never returns an assessment paired with a policy that changed during collection', async () => {
    const h = createHarness();
    let releaseCollection: (() => void) | undefined;
    let finishCollection: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      releaseCollection = resolve;
    });
    const finish = new Promise<void>((resolve) => {
      finishCollection = resolve;
    });
    const context = healthyContext();
    let collects = 0;
    const slow = (): ContextProvider => ({
      mode: 'live',
      listReleases: async () => [context.release],
      getRelease: async () => context.release,
      collect: async () => {
        collects += 1;
        if (collects === 1) {
          releaseCollection?.();
          await finish;
        }
        return context;
      },
      findIssueReleases: async () => undefined,
    });
    const fast = (): ContextProvider => ({
      ...slow(),
      collect: async () => context,
    });
    const first = h.service({ live: slow });
    const pending = first.assess('live', 'REL', '10001', { force: true });
    await started;

    const admin = h.service({ live: fast });
    await admin.saveSettings({ noGo: 50 });
    await admin.assess('live', 'REL', '10001', { force: true });
    finishCollection?.();

    const result = await pending;
    expect(result.assessment.policyVersion).toBe(result.policy.version);
    expect(result.policy.thresholds.noGo).toBe(50);
    expect(collects).toBe(2);
  });

  it('a stricter documentation policy changes the deterministic result', async () => {
    const h = createHarness();
    await h.service().saveSettings({ staleAfterDays: 7 });
    const a = await h.service().assess('demo', undefined, 'demo-2.5.0');
    expect(a.assessment.findings.some((f) => f.kind === 'stale_runbook')).toBe(true);
  });
});

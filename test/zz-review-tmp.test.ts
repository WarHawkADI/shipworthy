import { describe, expect, it } from 'vitest';
import { assessRelease } from '../src/core/assessment';
import { pathToGo, toAgentPayload } from '../src/core/report';
import { matchFindings } from '../src/core/what-if';
import { createActionHandlers } from '../src/actions/handlers';
import { blocker, component, coverageAll, healthyContext, issue, NOW, vulnerability } from './fixtures/context';
import { createHarness } from './fixtures/harness';
import { layoutBlastRadius, MAP_WIDTH } from '../static/gatekeeper/src/lib/blast-layout';

describe('review repros', () => {
  it('C: rec- prefix stripping breaks REC-* keys and rec-* component names', () => {
    const ctx = healthyContext({
      release: { ...healthyContext().release, projectKey: 'REC' },
      issues: [issue('REC-1', { statusCategory: 'indeterminate', status: 'In Progress', components: ['rec-engine'] })],
      dependencies: [blocker('REC-12', 'REC-1')],
      components: [component('rec-engine', { health: 'unhealthy', issueKeys: ['REC-1'] })],
      documents: [],
    });
    const a = assessRelease(ctx, { now: NOW });
    console.log('fingerprints', a.findings.map((f) => `${f.fingerprint} | entity0=${f.entities[0]?.key}`));
    const r = matchFindings(a.findings, ['REC-12', 'rec-engine', 'open_blocker:REC-12']);
    console.log('matches', r.matches.map((m) => [m.reference, m.findings.map((f) => f.fingerprint)]), 'unmatched', r.unmatched);
  });

  it('C2: action path', async () => {
    // demo only has PAY, so just show matchFindings above
  });

  it('D: pathToGo note for NO_GO + evidence gap points to verdict reasons that do not list gaps', () => {
    const a = assessRelease(
      healthyContext({
        vulnerabilities: [vulnerability('1')],
        coverage: coverageAll('complete', { dependencies: 'error' }),
      }),
      { now: NOW },
    );
    console.log('status', a.readiness.status, 'reasons', a.readiness.reasons);
    console.log('projections', a.recommendations.map((r) => [r.title, r.projectedAfter?.status]));
    console.log('pathToGo', pathToGo(a));
    console.log('payload verdict reasons', toAgentPayload(a).verdict.reasons);
  });

  it('B: simulateFixes on an assessment older than 24h re-collects and stores a new assessment', async () => {
    const h = createHarness();
    const service = h.service();
    const first = (await service.assess('demo', undefined, 'demo-2.4.0')).assessment;
    const step1 = first.recommendations[0]!;
    console.log('displayed', first.assessmentId, first.score, first.readiness.status, 'step1', step1.title, step1.findingFingerprints, step1.projectedAfter);
    // The world changes (someone patches the CVE); nobody re-assesses.
    await service.demoState.applyPatch('v240-patch-cve');
    h.clock.advance(25 * 3600 * 1000);
    const cached = (await service.cachedAssessment('demo', undefined, 'demo-2.4.0'))!.assessment;
    console.log('UI shows (cached)', cached.assessmentId, cached.score, cached.readiness.status);
    const whatIf = await service.simulateFixes('demo', undefined, 'demo-2.4.0', step1.findingFingerprints);
    console.log('what-if used', whatIf.assessmentId, 'current', whatIf.current, 'projected', whatIf.projected, 'unmatched', whatIf.unmatched);
    const latest = (await service.cachedAssessment('demo', undefined, 'demo-2.4.0'))!;
    console.log('latest stored now', latest.assessment.assessmentId, 'history length', latest.history.length);
    expect(whatIf.assessmentId).not.toBe(cached.assessmentId);
  });

  it('B2: concurrent what-if calls on a stale assessment each run a full collection', async () => {
    const h = createHarness();
    const service = h.service();
    await service.assess('demo', undefined, 'demo-2.4.0');
    h.clock.advance(25 * 3600 * 1000);
    let sets = 0;
    const origSet = h.store.set.bind(h.store);
    (h.store as unknown as { set: typeof h.store.set }).set = async (...args: Parameters<typeof h.store.set>) => {
      if (String(args[0]).startsWith('rg1:history')) sets++;
      return origSet(...args);
    };
    await Promise.all([1, 2, 3].map(() => h.service().simulateFixes('demo', undefined, 'demo-2.4.0', ['PAY-231'])));
    console.log('history entries written by 3 concurrent what-ifs:', sets);
  });

  it('E: blast map blocker labels at the horizontal extremes start/end at the canvas edge', () => {
    const ctx = healthyContext({
      issues: [issue('REL-1', { status: 'In Progress', statusCategory: 'indeterminate' }), issue('REL-2', { status: 'In Progress', statusCategory: 'indeterminate' })],
      dependencies: [blocker('INFRA-1234', 'REL-1'), blocker('INFRA-5678', 'REL-2')],
      components: [component('core-api', { issueKeys: ['REL-1', 'REL-2'] })],
    });
    const a = assessRelease(ctx, { now: NOW });
    const map = layoutBlastRadius(a);
    for (const b of map.blockers) {
      const approxWidth = b.key.length * 6.6; // 11px, weight 600
      const left = b.anchor === 'start' ? b.labelX : b.anchor === 'end' ? b.labelX - approxWidth : b.labelX - approxWidth / 2;
      console.log(b.key, 'x', b.x.toFixed(1), 'labelX', b.labelX.toFixed(1), b.anchor, 'text spans', left.toFixed(1), '→', (left + approxWidth).toFixed(1), 'of', MAP_WIDTH);
    }
    for (const i of map.issues) console.log(i.key, i.x.toFixed(1), i.y.toFixed(1), i.labelX.toFixed(1), i.anchor);
  });
});

void createActionHandlers;

import { describe, expect, it } from 'vitest';
import { assessRelease, refreshAssessment } from '../../src/core/assessment';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { coverageAll, healthyContext, NOW, vulnerability } from '../fixtures/context';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('sound evidential risk intervals & Subjective Logic', () => {
  it('yields zero epistemic gap when all 8 sources are complete and fresh', () => {
    const a = assessRelease(healthyContext(), { now: NOW });
    expect(a.evidential.verifiedFloor).toBe(0);
    expect(a.evidential.plausibleCeiling).toBe(0);
    expect(a.evidential.epistemicWidth).toBe(0);
    expect(a.evidential.dominance).toBe('CERTAIN_PASS');
    expect(a.evidential.opinion).toEqual({ beliefUnsafe: 0, disbeliefSafe: 1, uncertainty: 0 });
    expect(a.evidential.uncertaintyDrivers).toEqual([]);
  });

  it('widens the plausible ceiling without altering the verified floor when sources are unconfigured', () => {
    const ctx = healthyContext({
      vulnerabilities: [],
      builds: [],
      coverage: coverageAll('complete', { vulnerabilities: 'not_configured', builds: 'not_configured' }),
    });
    const a = assessRelease(ctx, { now: NOW });
    expect(a.evidential.verifiedFloor).toBe(0);
    expect(a.evidential.plausibleCeiling).toBeGreaterThanOrEqual(45);
    expect(a.evidential.epistemicWidth).toBe(a.evidential.plausibleCeiling - a.evidential.verifiedFloor);
    expect(a.evidential.dominance).toBe('INDETERMINATE');
    const sum = a.evidential.opinion.beliefUnsafe + a.evidential.opinion.disbeliefSafe + a.evidential.opinion.uncertainty;
    expect(sum).toBeCloseTo(1, 2);
    expect(a.evidential.uncertaintyDrivers[0]?.category).toBe('vulnerabilities');
    expect(a.evidential.uncertaintyDrivers[0]?.ceilingContribution).toBe(40);
  });

  it('is one-sided: adding passing evidence in unrelated sources never dilutes a confirmed critical CVE floor', () => {
    const missingOthers = assessRelease(
      healthyContext({
        vulnerabilities: [vulnerability('1', { severity: 'critical' })],
        coverage: coverageAll('not_configured', { issues: 'complete', dependencies: 'complete', vulnerabilities: 'complete' }),
      }),
      { now: NOW },
    );
    const passingOthers = assessRelease(
      healthyContext({
        vulnerabilities: [vulnerability('1', { severity: 'critical' })],
        coverage: coverageAll('complete'),
      }),
      { now: NOW },
    );
    // Floor stays monotonically preserved at 28; passing checks only narrow the ceiling.
    expect(missingOthers.evidential.verifiedFloor).toBe(28);
    expect(passingOthers.evidential.verifiedFloor).toBe(28);
    expect(passingOthers.evidential.plausibleCeiling).toBeLessThan(missingOthers.evidential.plausibleCeiling);
    expect(passingOthers.evidential.dominance).toBe('CERTAIN_BLOCK');
  });

  it('widens uncertainty monotonically as evidence ages, never shifting mass toward safety', () => {
    const fresh = assessRelease(healthyContext(), { now: NOW, policy: DEFAULT_POLICY });
    const aged = refreshAssessment(fresh, new Date(NOW.getTime() + 10 * DAY_MS), DEFAULT_POLICY);
    expect(aged.evidential.verifiedFloor).toBe(fresh.evidential.verifiedFloor);
    expect(aged.evidential.plausibleCeiling).toBeGreaterThan(fresh.evidential.plausibleCeiling);
    expect(aged.evidential.opinion.uncertainty).toBeGreaterThan(fresh.evidential.opinion.uncertainty);
    expect(aged.evidential.opinion.disbeliefSafe).toBeLessThan(fresh.evidential.opinion.disbeliefSafe);
  });

  it('always maintains verifiedFloor <= score <= plausibleCeiling even when an operational category is already capped', () => {
    // 2 critical vulnerabilities saturate vulnerability cap (40), while builds is not_configured (+0.9 missing_evidence).
    const a = assessRelease(
      healthyContext({
        vulnerabilities: [vulnerability('1', { severity: 'critical' }), vulnerability('2', { severity: 'critical' })],
        builds: [],
        coverage: coverageAll('complete', { builds: 'not_configured' }),
      }),
      { now: NOW },
    );
    expect(a.evidential.verifiedFloor).toBeLessThanOrEqual(a.score);
    expect(a.score).toBeLessThanOrEqual(a.evidential.plausibleCeiling);
  });
});

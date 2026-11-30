import { describe, expect, it } from 'vitest';
import { computeConfidence, computeCoverage, computeFreshness, freshnessFactor } from '../../src/core/confidence';
import { DEFAULT_POLICY } from '../../src/core/policy';
import { coverageAll, NOW } from '../fixtures/context';

const freshness = computeFreshness(NOW.toISOString(), NOW, DEFAULT_POLICY);

describe('evidence coverage', () => {
  it('is 100% when every source was checked, including sources with nothing linked', () => {
    expect(computeCoverage(coverageAll('complete'), DEFAULT_POLICY).percent).toBe(100);
    expect(computeCoverage(coverageAll('empty'), DEFAULT_POLICY).percent).toBe(100);
  });

  it('weights categories and gives half credit for partial results', () => {
    const coverage = computeCoverage(coverageAll('complete', { pullRequests: 'partial', vulnerabilities: 'not_configured' }), DEFAULT_POLICY);
    // 100 - 15 (vulnerabilities) - 7.5 (half of pull requests)
    expect(coverage.percent).toBe(78);
  });

  it('treats categories that were never reported as unavailable', () => {
    const coverage = computeCoverage([], DEFAULT_POLICY);
    expect(coverage.percent).toBe(0);
    expect(coverage.categories.every((c) => c.state === 'unavailable')).toBe(true);
  });
});

describe('confidence', () => {
  it('is 100% with complete, fresh evidence', () => {
    const c = computeConfidence(computeCoverage(coverageAll('complete'), DEFAULT_POLICY), freshness, DEFAULT_POLICY);
    expect(c.score).toBe(100);
    expect(c.level).toBe('high');
  });

  it('discounts sources that returned nothing linked, because absence is not proof of safety', () => {
    const c = computeConfidence(
      computeCoverage(coverageAll('complete', { pullRequests: 'empty', deployments: 'empty', vulnerabilities: 'empty' }), DEFAULT_POLICY),
      freshness,
      DEFAULT_POLICY,
    );
    // pull requests 15, deployments 12, vulnerabilities 15 each earn 25% credit: 100 - 0.75 * 42
    expect(c.score).toBe(69);
    expect(c.level).toBe('medium');
  });

  it('gives full credit to an empty dependency check, since links come from the issues themselves', () => {
    const c = computeConfidence(computeCoverage(coverageAll('complete', { dependencies: 'empty' }), DEFAULT_POLICY), freshness, DEFAULT_POLICY);
    expect(c.score).toBe(100);
  });

  it.each([
    [30, 1],
    [120, 0.9],
    [3 * 24 * 60, 0.75],
    [10 * 24 * 60, 0.5],
  ])('applies the freshness factor for %i-minute-old evidence', (minutes, factor) => {
    expect(freshnessFactor(minutes, DEFAULT_POLICY)).toBe(factor);
  });

  it('explains its factors', () => {
    const c = computeConfidence(computeCoverage(coverageAll('complete', { builds: 'error' }), DEFAULT_POLICY), freshness, DEFAULT_POLICY);
    expect(c.factors.map((f) => f.id)).toEqual(['evidence-strength', 'freshness']);
    expect(c.factors[0]?.detail).toContain('7 of 8');
  });
});

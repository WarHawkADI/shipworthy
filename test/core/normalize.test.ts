import { describe, expect, it } from 'vitest';
import {
  mergeCoverage,
  normalizeStatusCategory,
  normalizeVulnerabilitySeverity,
  normalizeVulnerabilityStatus,
} from '../../src/core/normalize';
import type { CategoryCoverage } from '../../src/models/evidence';
import { digestOf, stableStringify } from '../../src/utils/hash';

const cov = (state: CategoryCoverage['state'], itemCount = 0): CategoryCoverage => ({ category: 'pullRequests', state, itemCount, sources: ['teamwork-graph'] });

describe('normalisation', () => {
  it.each([
    ['done', 'done'],
    ['Done', 'done'],
    ['indeterminate', 'indeterminate'],
    ['new', 'new'],
    ['To Do', 'new'],
    ['weird', 'unknown'],
    [undefined, 'unknown'],
  ])('maps status category %s to %s', (input, expected) => {
    expect(normalizeStatusCategory(input)).toBe(expected);
  });

  it.each([
    ['CRITICAL', 'critical'],
    ['Moderate', 'medium'],
    ['informational', 'low'],
    ['', 'unknown'],
  ])('maps vulnerability severity %s to %s', (input, expected) => {
    expect(normalizeVulnerabilitySeverity(input)).toBe(expected);
  });

  it.each([
    ['OPEN', 'OPEN'],
    ['FIXED', 'CLOSED'],
    ['ACCEPTED_RISK', 'IGNORED'],
    ['something', 'UNKNOWN'],
  ])('maps vulnerability status %s to %s', (input, expected) => {
    expect(normalizeVulnerabilityStatus(input)).toBe(expected);
  });
});

describe('coverage merging across sources', () => {
  it.each([
    [['complete', 'empty'], 'complete'],
    [['empty', 'empty'], 'empty'],
    [['empty', 'partial'], 'partial'],
    [['complete', 'error'], 'partial'],
    [['error', 'unavailable'], 'error'],
    [['not_configured', 'not_configured'], 'not_configured'],
  ] as const)('merges %j into %s', (states, expected) => {
    expect(mergeCoverage(states.map((s) => cov(s))).state).toBe(expected);
  });

  it('sums item counts and keeps distinct sources', () => {
    const merged = mergeCoverage([cov('complete', 2), { ...cov('complete', 3), sources: ['demo'] }]);
    expect(merged.itemCount).toBe(5);
    expect(merged.sources).toEqual(['demo', 'teamwork-graph']);
  });
});

describe('stable hashing', () => {
  it('ignores key order', () => {
    expect(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe(stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
    expect(digestOf({ x: 1, y: 2 })).toBe(digestOf({ y: 2, x: 1 }));
  });

  it('changes when content changes', () => {
    expect(digestOf({ x: 1 })).not.toBe(digestOf({ x: 2 }));
  });
});

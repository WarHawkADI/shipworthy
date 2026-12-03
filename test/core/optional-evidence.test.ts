import { describe, expect, it } from 'vitest';
import { assessRelease, refreshAssessment } from '../../src/core/assessment';
import { toReadinessBrief } from '../../src/core/brief';
import { computeConfidence, computeCoverage, computeFreshness } from '../../src/core/confidence';
import {
  DEFAULT_POLICY,
  isWaivedEvidence,
  normalizeOptionalCategories,
  OPTIONAL_EVIDENCE_CATEGORIES,
  resolvePolicy,
  validatePolicy,
} from '../../src/core/policy';
import { toAgentPayload } from '../../src/core/report';
import type { CoverageState, EvidenceCategory } from '../../src/models/evidence';
import { coverageAll, healthyContext, NOW, vulnerability } from '../fixtures/context';

const DEV_TOOLS: EvidenceCategory[] = ['pullRequests', 'builds', 'deployments', 'vulnerabilities'];
const optional = (categories: EvidenceCategory[] = DEV_TOOLS) => resolvePolicy({ evidence: { optionalCategories: categories } });
const freshness = computeFreshness(NOW.toISOString(), NOW, DEFAULT_POLICY);

/**
 * A clean release on a live site without connected development tools: nothing linked, no persisted queries,
 * and components partial because live component health is unavailable.
 */
const noDevTools = (extra: Partial<Record<EvidenceCategory, CoverageState>> = {}) =>
  healthyContext({
    pullRequests: [],
    builds: [],
    deployments: [],
    vulnerabilities: [],
    coverage: coverageAll('complete', {
      pullRequests: 'empty',
      deployments: 'empty',
      builds: 'not_configured',
      vulnerabilities: 'not_configured',
      components: 'partial',
      ...extra,
    }),
  });

describe('optional evidence policy', () => {
  it('can never make work items or dependencies optional', () => {
    expect(OPTIONAL_EVIDENCE_CATEGORIES).not.toContain('issues');
    expect(OPTIONAL_EVIDENCE_CATEGORIES).not.toContain('dependencies');
    expect(resolvePolicy({ evidence: { optionalCategories: ['issues', 'dependencies', 'builds'] as EvidenceCategory[] } }).evidence.optionalCategories).toEqual(['builds']);
    expect(validatePolicy(optional())).toEqual([]);
  });

  it('names the policy after its content, independent of order and duplicates', () => {
    const a = optional(['vulnerabilities', 'builds']);
    const b = resolvePolicy({ evidence: { optionalCategories: ['builds', 'vulnerabilities', 'builds'] } });
    expect(a.version).toBe(b.version);
    expect(a.version).not.toBe(DEFAULT_POLICY.version);
    expect(resolvePolicy({ evidence: { optionalCategories: [] } }).version).toBe(DEFAULT_POLICY.version);
    expect(normalizeOptionalCategories('builds')).toEqual([]);
  });

  it('waives only "not configured" and "nothing linked", never errors, timeouts or partial results', () => {
    const policy = optional(['builds']);
    expect(isWaivedEvidence('builds', 'not_configured', policy)).toBe(true);
    expect(isWaivedEvidence('builds', 'empty', policy)).toBe(true);
    for (const state of ['error', 'unavailable', 'partial', 'complete'] as const) {
      expect(isWaivedEvidence('builds', state, policy)).toBe(false);
    }
    expect(isWaivedEvidence('deployments', 'empty', policy)).toBe(false);
  });
});

describe('coverage and confidence with optional sources', () => {
  it('leaves out an unconfigured optional source and keeps a checked, empty one as checked', () => {
    const states = { builds: 'not_configured', vulnerabilities: 'not_configured', pullRequests: 'empty' } as const;
    expect(computeCoverage(coverageAll('complete', states), DEFAULT_POLICY).percent).toBe(80);
    const coverage = computeCoverage(coverageAll('complete', states), optional());
    expect(coverage.percent).toBe(100);
    const byCategory = Object.fromEntries(coverage.categories.map((c) => [c.category, c]));
    expect(byCategory.builds).toMatchObject({ optional: true, waived: true });
    expect(byCategory.pullRequests).toMatchObject({ optional: true, waived: true });
    expect(byCategory.deployments).toMatchObject({ optional: true });
    expect(byCategory.deployments?.waived).toBeUndefined();
    expect(byCategory.issues?.optional).toBeUndefined();
  });

  it('never lowers coverage or confidence compared with the default policy, whatever state the other sources are in', () => {
    const states: CoverageState[] = ['complete', 'empty', 'partial', 'unavailable', 'not_configured', 'error'];
    const allOptional = optional([...OPTIONAL_EVIDENCE_CATEGORIES]);
    for (const background of states) {
      for (const state of states) {
        for (const category of OPTIONAL_EVIDENCE_CATEGORIES) {
          const raw = coverageAll(background, { [category]: state });
          const before = computeCoverage(raw, DEFAULT_POLICY);
          const beforeConfidence = computeConfidence(before, freshness, DEFAULT_POLICY);
          for (const policy of [optional([category]), allOptional]) {
            const after = computeCoverage(raw, policy);
            expect(after.percent).toBeGreaterThanOrEqual(before.percent);
            expect(computeConfidence(after, freshness, policy).factors[0]!.value).toBeGreaterThanOrEqual(beforeConfidence.factors[0]!.value);
          }
        }
      }
    }
  });

  it('only says an optional source is not counted when leaving it out is what the score used', () => {
    // Everything else failed: leaving the empty optional source out would lower confidence, so it is counted as usual.
    const raw = coverageAll('error', { pullRequests: 'empty' });
    const policy = optional(['pullRequests']);
    const confidence = computeConfidence(computeCoverage(raw, policy), freshness, policy);
    expect(confidence.factors[0]?.value).toBe(computeConfidence(computeCoverage(raw, DEFAULT_POLICY), freshness, DEFAULT_POLICY).factors[0]?.value);
    expect(confidence.factors[0]?.detail).not.toContain('not counted');
  });

  it('still lowers confidence when an optional source fails', () => {
    const coverage = computeCoverage(coverageAll('complete', { vulnerabilities: 'error' }), optional());
    expect(coverage.categories.find((c) => c.category === 'vulnerabilities')?.waived).toBeUndefined();
    expect(computeConfidence(coverage, freshness, optional()).score).toBe(85);
  });

  it('says how many optional sources are not counted', () => {
    const coverage = computeCoverage(coverageAll('complete', { builds: 'not_configured', deployments: 'empty' }), optional());
    const detail = computeConfidence(coverage, freshness, optional()).factors[0]?.detail;
    expect(detail).toContain('7 of 8 sources could be checked');
    expect(detail).toContain('2 optional sources without linked data are not counted (policy).');
  });
});

describe('assessments with optional sources', () => {
  it('lets a clean release without development tools reach Go only when the policy says those tools are optional', () => {
    const strict = assessRelease(noDevTools(), { now: NOW });
    expect(strict.readiness.status).toBe('NEEDS_INVESTIGATION');
    expect(strict.findings.map((f) => f.fingerprint)).toContain('evidence_unavailable:vulnerabilities');

    const relaxed = assessRelease(noDevTools(), { now: NOW, policy: optional() });
    expect(relaxed.readiness.status).toBe('GO');
    // Weights: issues 20, dependencies 15, components 10 (partial: half credit), documentation 8; waived sources left out.
    expect(relaxed.confidence.score).toBe(91);
    // Coverage leaves out only the unconfigured builds (5) and vulnerabilities (15); empty sources were checked.
    expect(relaxed.coverage.percent).toBe(94);
    // The partial component data is a real gap and stays; the waived sources raise nothing.
    expect(relaxed.findings.filter((f) => f.category === 'missing_evidence').map((f) => f.fingerprint)).toEqual(['evidence_unavailable:components']);
  });

  it('still scores and gates on anything an optional source reports', () => {
    const context = noDevTools({ vulnerabilities: 'complete' });
    const withCve = { ...context, vulnerabilities: [vulnerability('cve', { severity: 'critical', status: 'OPEN' })] };
    const a = assessRelease(withCve, { now: NOW, policy: optional() });
    expect(a.readiness.status).toBe('NO_GO');
    expect(a.findings.some((f) => f.kind === 'open_vulnerability' && f.gating)).toBe(true);
  });

  it('keeps a failing optional source visible as an evidence gap', () => {
    const a = assessRelease(noDevTools({ vulnerabilities: 'error' }), { now: NOW, policy: optional() });
    expect(a.findings.map((f) => f.fingerprint)).toContain('evidence_unavailable:vulnerabilities');
    expect(a.coverage.percent).toBeLessThan(100);
  });

  it('re-derives coverage when a cached assessment is refreshed under the same policy, with identical results', () => {
    const policy = optional();
    const a = assessRelease(noDevTools(), { now: NOW, policy });
    const refreshed = refreshAssessment(a, NOW, policy);
    expect(refreshed.coverage).toEqual(a.coverage);
    expect(refreshed.confidence).toEqual(a.confidence);
    expect(refreshed.readiness).toEqual(a.readiness);
  });

  it('labels waived sources in the brief and in the agent report', () => {
    const policy = optional();
    const a = assessRelease(noDevTools(), { now: NOW, policy });
    expect(toReadinessBrief(a, policy)).toContain('_Optional by policy, so these gaps do not lower coverage or confidence: pull requests, builds, deployments, vulnerabilities. These areas are unverified._');
    expect(toReadinessBrief(assessRelease(noDevTools(), { now: NOW }), DEFAULT_POLICY)).not.toContain('Optional by policy');

    const evidence = toAgentPayload(a, policy).evidence;
    expect(evidence.find((e) => e.category === 'builds')).toMatchObject({ optional: true, notCountedByPolicy: true });
    expect(evidence.find((e) => e.category === 'work items')).not.toHaveProperty('optional');
  });
});

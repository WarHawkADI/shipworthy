import { describe, expect, it } from 'vitest';
import { assessRelease, summarizeAssessment } from '../../src/core/assessment';
import { AssessmentRepository, fitForStorage } from '../../src/storage/assessments';
import { DecisionRepository } from '../../src/storage/decisions';
import { DemoStateRepository } from '../../src/storage/demo-state';
import { buildKey, keySegment, MemoryKeyValueStore, type KeyValueStore } from '../../src/storage/kv';
import type { DecisionRecord } from '../../src/models/decision';
import { healthyContext, issue, NOW } from '../fixtures/context';

const summary = () => summarizeAssessment(assessRelease(healthyContext(), { now: NOW }));

function decision(overrides: Partial<Omit<DecisionRecord, 'id' | 'sequence'>> = {}): Omit<DecisionRecord, 'id' | 'sequence'> {
  return {
    mode: 'live',
    projectKey: 'REL',
    releaseId: '10001',
    releaseName: 'v1.0.0',
    decision: 'GO',
    justification: 'All checks passed and QA signed off.',
    decidedAt: NOW.toISOString(),
    channel: 'jira-ui',
    actor: { accountId: 'acc-1', displayName: 'Dana' },
    assessment: summary(),
    overridesRecommendation: false,
    ...overrides,
  };
}

describe('key building', () => {
  it('sanitises segments so user data cannot change the key structure', () => {
    expect(keySegment('a:b/c d')).toBe('a_b_c_d');
    expect(buildKey('decision', 'live', 'REL', '10001')).toBe('rg1:decision:live:REL:10001');
    expect(() => buildKey('x'.repeat(600))).toThrow('too long');
  });
});

describe('memory store', () => {
  it('expires entries after their TTL and never returns shared references', async () => {
    let now = NOW.getTime();
    const store = new MemoryKeyValueStore(() => new Date(now));
    await store.set('k', { a: 1 }, { ttlSeconds: 10 });
    const value = await store.get<{ a: number }>('k');
    value!.a = 2;
    expect(await store.get('k')).toEqual({ a: 1 });
    now += 11_000;
    expect(await store.get('k')).toBeUndefined();
  });
});

describe('decision audit trail', () => {
  it('appends decisions with increasing sequence numbers and never overwrites earlier ones', async () => {
    const repo = new DecisionRepository(new MemoryKeyValueStore());
    const first = await repo.append(decision({ decision: 'NO_GO', justification: 'Blocked by OPS-1, re-check tomorrow.' }));
    const second = await repo.append(decision({ decision: 'GO' }));
    expect([first.sequence, second.sequence]).toEqual([1, 2]);
    const all = await repo.list('live', 'REL', '10001');
    expect(all.map((d) => d.decision)).toEqual(['GO', 'NO_GO']);
    expect(all[1]?.justification).toBe('Blocked by OPS-1, re-check tomorrow.');
  });

  it('retries with the next sequence when another writer claimed the key first', async () => {
    const store = new MemoryKeyValueStore();
    let raced = false;
    const racing: KeyValueStore = {
      get: (k) => store.get(k),
      set: (k, v, o) => store.set(k, v, o),
      delete: (k) => store.delete(k),
      listByPrefix: (p, o) => store.listByPrefix(p, o),
      setIfAbsent: async (k, v) => {
        if (!raced) {
          raced = true;
          await store.set(k, { ...(v as DecisionRecord), justification: 'written by a concurrent request' });
          return false;
        }
        return store.setIfAbsent(k, v);
      },
    };
    const repo = new DecisionRepository(racing);
    const record = await repo.append(decision());
    expect(record.sequence).toBe(2);
    const all = await repo.list('live', 'REL', '10001');
    expect(all).toHaveLength(2);
    expect(all.find((d) => d.sequence === 1)?.justification).toBe('written by a concurrent request');
  });

  it('keeps live and demo decisions separate and only clears demo ones', async () => {
    const repo = new DecisionRepository(new MemoryKeyValueStore());
    await repo.append(decision());
    await repo.append(decision({ mode: 'demo', projectKey: 'PAY', releaseId: 'demo-2.4.0' }));
    expect(await repo.clearDemo()).toBe(1);
    expect(await repo.list('live', 'REL', '10001')).toHaveLength(1);
    expect(await repo.list('demo', 'PAY', 'demo-2.4.0')).toHaveLength(0);
  });

  it('reports the latest decision per release', async () => {
    const repo = new DecisionRepository(new MemoryKeyValueStore());
    await repo.append(decision({ decision: 'NO_GO' }));
    await repo.append(decision({ decision: 'GO' }));
    await repo.append(decision({ releaseId: '10002', decision: 'NO_GO' }));
    const latest = await repo.latestByRelease('live', 'REL');
    expect(latest.get('10001')?.decision).toBe('GO');
    expect(latest.get('10002')?.decision).toBe('NO_GO');
  });
});

describe('assessment cache', () => {
  it('isolates live assessments per viewer', async () => {
    const repo = new AssessmentRepository(new MemoryKeyValueStore());
    const a = assessRelease(healthyContext(), { now: NOW });
    await repo.save({ mode: 'live', viewerId: 'alice' }, a, summarizeAssessment(a));
    expect(await repo.getLatest({ mode: 'live', viewerId: 'alice' }, 'REL', '10001')).toBeDefined();
    expect(await repo.getLatest({ mode: 'live', viewerId: 'bob' }, 'REL', '10001')).toBeUndefined();
    await expect(repo.getLatest({ mode: 'live' }, 'REL', '10001')).rejects.toThrow('viewer identity');
  });

  it('keeps a bounded history of summaries', async () => {
    const repo = new AssessmentRepository(new MemoryKeyValueStore());
    for (let i = 0; i < 25; i++) {
      const a = assessRelease(healthyContext(), { now: new Date(NOW.getTime() + i * 60_000) });
      await repo.save({ mode: 'demo' }, a, summarizeAssessment(a));
    }
    const history = await repo.listHistory({ mode: 'demo' }, 'REL', '10001');
    expect(history).toHaveLength(20);
    expect((history[19]?.assessedAt ?? '') > (history[0]?.assessedAt ?? '')).toBe(true);
  });
});

describe('storage size guard', () => {
  it('trims stored evidence lists for very large releases but keeps every finding and the score', () => {
    const issues = Array.from({ length: 400 }, (_, i) =>
      issue(`REL-${i + 1}`, { summary: `A long work item summary number ${i + 1} `.repeat(4), status: 'In Progress', statusCategory: 'indeterminate' }),
    );
    const big = assessRelease(healthyContext({ issues }), { now: NOW });
    const stored = fitForStorage(big, 60_000);
    expect(new TextEncoder().encode(JSON.stringify(stored)).length).toBeLessThanOrEqual(60_000);
    expect(stored.entities.issues.length).toBeLessThan(big.entities.issues.length);
    expect(stored.findings).toEqual(big.findings);
    expect(stored.score).toBe(big.score);
    expect(stored.warnings.at(-1)).toContain('scoring used all evidence');
  });

  it('leaves normal assessments untouched', () => {
    const a = assessRelease(healthyContext(), { now: NOW });
    expect(fitForStorage(a)).toBe(a);
  });
});

describe('demo state', () => {
  it('only accepts known remediation steps and can be reset', async () => {
    const repo = new DemoStateRepository(new MemoryKeyValueStore());
    await repo.applyPatch('v240-patch-cve');
    await repo.applyPatch('v240-patch-cve');
    expect(await repo.getAppliedPatches()).toEqual(['v240-patch-cve']);
    await expect(repo.applyPatch('drop-tables')).rejects.toThrow('Unknown demo patch');
    await repo.reset();
    expect(await repo.getAppliedPatches()).toEqual([]);
  });
});

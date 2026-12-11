import { describe, expect, it, vi } from 'vitest';
import { assessRelease, summarizeAssessment } from '../../src/core/assessment';
import { AssessmentRepository, fitForStorage } from '../../src/storage/assessments';
import { DecisionRepository } from '../../src/storage/decisions';
import { DemoStateRepository } from '../../src/storage/demo-state';
import { buildKey, keySegment, MemoryKeyValueStore, type KeyValueStore } from '../../src/storage/kv';
import { verifyAuditTrail } from '../../src/core/transparency';
import type { DecisionRecord } from '../../src/models/decision';
import { blocker, healthyContext, issue, NOW, pullRequest } from '../fixtures/context';

const summary = () => summarizeAssessment(assessRelease(healthyContext(), { now: NOW }));

/** Rejects writes above the Forge KVS value limit (240 KiB), like the real store. */
class SizeCheckedStore extends MemoryKeyValueStore {
  override async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
    if (new TextEncoder().encode(JSON.stringify(value)).length > 240 * 1024) throw new Error(`Value for ${key} exceeds 240 KiB`);
    return super.set(key, value, options);
  }
}

/** A 300-work-item release with many unfinished Highest-priority items, open blockers and open pull requests. */
function hugeAssessment(highest: number, blockers: number, openPullRequests: number) {
  const issues = Array.from({ length: 300 }, (_, i) =>
    issue(`REL-${i + 1}`, { priority: i < highest ? 'Highest' : 'Medium', status: 'In Progress', statusCategory: 'indeterminate' }),
  );
  return assessRelease(
    healthyContext({
      issues,
      dependencies: Array.from({ length: blockers }, (_, i) => blocker(`OPS-${i + 1}`, `REL-${(i % 300) + 1}`)),
      pullRequests: Array.from({ length: openPullRequests }, (_, i) =>
        pullRequest(`${i + 1}`, { status: 'OPEN', issueKeys: [`REL-${(i % 300) + 1}`], url: `https://github.com/acme/core/pull/${i + 1}` }),
      ),
    }),
    { now: NOW },
  );
}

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

  it('chains new decisions onto ones recorded before the transparency log existed', async () => {
    // A decision exactly as the previous app version stored it: no previousHash, leafHash or merkleRoot.
    const store = new MemoryKeyValueStore();
    const prefix = `${buildKey('decision', 'live', 'REL', '10001')}:`;
    const legacy: DecisionRecord = { ...decision({ decision: 'NO_GO', justification: 'Recorded by the earlier version.' }), id: `${prefix}000001`, sequence: 1 };
    expect(await store.setIfAbsent(`${prefix}000001`, legacy)).toBe(true);

    const repo = new DecisionRepository(store);
    const next = await repo.append(decision({ decision: 'GO' }));
    expect(next.sequence).toBe(2);
    const trail = await repo.list('live', 'REL', '10001');
    const verified = verifyAuditTrail(trail);
    expect(verified).toMatchObject({ valid: true, checkedCount: 2, legacyUnchainedCount: 1, violations: [] });

    // Rewriting the legacy entry afterwards is still detected, because the new entry chains to its content.
    const tampered = trail.map((r) => (r.sequence === 1 ? { ...r, justification: 'Quietly edited later.' } : r));
    expect(verifyAuditTrail(tampered).valid).toBe(false);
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

  it('compacts finding details for releases with hundreds of findings, keeping every finding and contribution', () => {
    const big = hugeAssessment(150, 40, 50);
    expect(new TextEncoder().encode(JSON.stringify(big)).length).toBeGreaterThan(300_000);

    const stored = fitForStorage(big);
    expect(new TextEncoder().encode(JSON.stringify(stored)).length).toBeLessThanOrEqual(200_000);
    expect(stored.score).toBe(big.score);
    expect(stored.readiness).toEqual(big.readiness);
    expect(stored.scopeIssueKeys).toEqual(big.scopeIssueKeys);
    expect(stored.findings.map((f) => [f.fingerprint, f.contribution, f.relatedIssueKeys])).toEqual(
      big.findings.map((f) => [f.fingerprint, f.contribution, f.relatedIssueKeys]),
    );
    expect(stored.findings[0]).toEqual(big.findings[0]);
    expect(stored.warnings.at(-1)).toContain('the score, verdict, findings and their contributions are unchanged');
  });

  it('splits the findings of a very large release across several values and reads them back intact', async () => {
    const store = new SizeCheckedStore();
    const repo = new AssessmentRepository(store);
    const scope = { mode: 'live' as const, viewerId: 'u1' };
    const partKeys = async () => (await store.listByPrefix('rg1:assessment-part:', { limit: 100 })).items.length;

    const big = hugeAssessment(300, 300, 300);
    const stored = await repo.save(scope, big, summarizeAssessment(big));
    expect(await partKeys()).toBeGreaterThan(1);
    const back = await repo.getLatest(scope, 'REL', '10001');
    expect(back).toEqual(stored);
    expect(back?.findings.map((f) => [f.fingerprint, f.contribution, f.relatedIssueKeys])).toEqual(
      big.findings.map((f) => [f.fingerprint, f.contribution, f.relatedIssueKeys]),
    );

    const nextAt = new Date(NOW.getTime() + 60_000);
    const next = assessRelease(healthyContext({ collectedAt: nextAt.toISOString() }), { now: nextAt });
    await repo.save(scope, next, summarizeAssessment(next));
    expect(await partKeys()).toBe(0);
    expect((await repo.getLatest(scope, 'REL', '10001'))?.assessmentId).toBe(next.assessmentId);
  });

  it('treats an assessment with a missing part as not cached', async () => {
    const store = new MemoryKeyValueStore();
    const repo = new AssessmentRepository(store);
    const scope = { mode: 'demo' as const };
    const big = hugeAssessment(300, 300, 300);
    await repo.save(scope, big, summarizeAssessment(big));
    const [firstPart] = (await store.listByPrefix('rg1:assessment-part:', { limit: 1 })).items;
    await store.delete(firstPart?.key ?? '');
    expect(await repo.getLatest(scope, 'REL', '10001')).toBeUndefined();
  });

  it('ignores assessments stored by an earlier version of the app', async () => {
    const store = new MemoryKeyValueStore();
    const repo = new AssessmentRepository(store);
    const a = assessRelease(healthyContext(), { now: NOW });
    await repo.save({ mode: 'demo' }, a, summarizeAssessment(a));
    const prefix = `${buildKey('assessment', 'demo', 'shared', 'REL', '10001')}:`;
    const [head] = (await store.listByPrefix<typeof a>(prefix, { limit: 1 })).items;
    expect(head).toBeDefined();
    await store.set(head!.key, { ...head!.value, schemaVersion: 1 });
    expect(await repo.getLatest({ mode: 'demo' }, 'REL', '10001')).toBeUndefined();
  });

  it('fails with an actionable error when a release exceeds even split storage', async () => {
    const repo = new AssessmentRepository(new MemoryKeyValueStore(), { valueBytes: 20_000, maxFindingParts: 2 });
    const big = hugeAssessment(150, 40, 50);
    await expect(repo.save({ mode: 'demo' }, big, summarizeAssessment(big))).rejects.toMatchObject({
      code: 'TOO_LARGE',
      hint: expect.stringContaining('Split the release'),
    });
  });

  it('cleans split parts and preserves the old head when a new head commit fails', async () => {
    class FailHeadStore extends MemoryKeyValueStore {
      failNextHead = false;
      override async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
        if (this.failNextHead && key.startsWith('rg1:assessment:')) {
          throw new Error('injected head failure');
        }
        return super.set(key, value, options);
      }
    }
    const store = new FailHeadStore();
    const repo = new AssessmentRepository(store, { valueBytes: 50_000, maxFindingParts: 100 });
    const scope = { mode: 'demo' as const };
    const old = assessRelease(healthyContext(), { now: NOW });
    await repo.save(scope, old, summarizeAssessment(old));

    store.failNextHead = true;
    const big = hugeAssessment(300, 300, 300);
    await expect(repo.save(scope, big, summarizeAssessment(big))).rejects.toThrow('injected head failure');
    expect((await repo.getLatest(scope, 'REL', '10001'))?.assessmentId).toBe(old.assessmentId);
    expect((await store.listByPrefix('rg1:assessment-part:', { limit: 100 })).items).toEqual([]);
  });

  it('keeps a committed assessment readable when its summary index update fails', async () => {
    class FailIndexStore extends MemoryKeyValueStore {
      override async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
        if (key.startsWith('rg1:summary:')) throw new Error('injected index failure');
        return super.set(key, value, options);
      }
    }
    const store = new FailIndexStore();
    const repo = new AssessmentRepository(store);
    const assessment = assessRelease(healthyContext(), { now: NOW });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(repo.save({ mode: 'demo' }, assessment, summarizeAssessment(assessment))).resolves.toEqual(assessment);
    expect((await repo.getLatest({ mode: 'demo' }, 'REL', '10001'))?.assessmentId).toBe(assessment.assessmentId);
    expect(
      (await repo.listSummaries({ mode: 'demo' }, 'REL')).get('10001')?.summary.assessmentId,
    ).toBe(assessment.assessmentId);
    expect(logged).toHaveBeenCalledWith(
      '[shipworthy] assessment committed but its summary index update failed',
      expect.any(Error),
    );
    logged.mockRestore();
  });

  it('keeps the newest evidence authoritative when an older concurrent assessment finishes last', async () => {
    const store = new MemoryKeyValueStore();
    const repo = new AssessmentRepository(store);
    const scope = { mode: 'live' as const, viewerId: 'u1' };
    const olderAt = new Date(NOW.getTime() - 60_000);
    const older = assessRelease(healthyContext({ collectedAt: olderAt.toISOString() }), { now: olderAt });
    const newer = assessRelease(
      healthyContext({ collectedAt: NOW.toISOString(), issues: [issue('REL-1'), issue('REL-2', { summary: 'New evidence' })] }),
      { now: NOW },
    );

    await repo.save(scope, newer, summarizeAssessment(newer));
    await repo.save(scope, older, summarizeAssessment(older));

    expect((await repo.getLatest(scope, 'REL', '10001'))?.assessmentId).toBe(newer.assessmentId);
    expect((await repo.listSummaries(scope, 'REL')).get('10001')?.summary.assessmentId).toBe(newer.assessmentId);
  });

  it('does not let an earlier save prune a newer head that committed during its cleanup', async () => {
    let headLists = 0;
    let markPaused: (() => void) | undefined;
    let resume: (() => void) | undefined;
    const paused = new Promise<void>((resolve) => {
      markPaused = resolve;
    });
    const resumed = new Promise<void>((resolve) => {
      resume = resolve;
    });
    class PausingStore extends MemoryKeyValueStore {
      override async listByPrefix<T>(prefix: string, options?: { limit?: number; cursor?: string }) {
        if (prefix.startsWith('rg1:assessment:') && !prefix.startsWith('rg1:assessment-current:')) {
          headLists += 1;
          if (headLists === 2) {
            markPaused?.();
            await resumed;
          }
        }
        return super.listByPrefix<T>(prefix, options);
      }
    }
    const store = new PausingStore();
    const repo = new AssessmentRepository(store);
    const scope = { mode: 'live' as const, viewerId: 'u1' };
    const olderAt = new Date(NOW.getTime() - 60_000);
    const older = assessRelease(healthyContext({ collectedAt: olderAt.toISOString() }), { now: olderAt });
    const newer = assessRelease(healthyContext(), { now: NOW });

    const olderSave = repo.save(scope, older, summarizeAssessment(older));
    await paused;
    await repo.save(scope, newer, summarizeAssessment(newer));
    resume?.();

    expect((await olderSave).assessmentId).toBe(newer.assessmentId);
    expect((await repo.getLatest(scope, 'REL', '10001'))?.assessmentId).toBe(newer.assessmentId);
    expect((await repo.listSummaries(scope, 'REL')).get('10001')?.summary.assessmentId).toBe(newer.assessmentId);
  });

  it('does not delete parts from a previously committed split assessment when a retry fails', async () => {
    class FailNextHead extends MemoryKeyValueStore {
      fail = false;
      override async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
        if (this.fail && key.startsWith('rg1:assessment:')) throw new Error('injected retry failure');
        return super.set(key, value, options);
      }
    }
    const store = new FailNextHead();
    const repo = new AssessmentRepository(store, { valueBytes: 50_000, maxFindingParts: 100 });
    const scope = { mode: 'demo' as const };
    const big = hugeAssessment(300, 300, 300);
    await repo.save(scope, big, summarizeAssessment(big));

    store.fail = true;
    await expect(repo.save(scope, big, summarizeAssessment(big))).rejects.toThrow('injected retry failure');
    store.fail = false;
    expect((await repo.getLatest(scope, 'REL', '10001'))?.findings).toHaveLength(big.findings.length);
  });

  it('rolls back a new head when publishing its recency cursor fails', async () => {
    class FailNextCursor extends MemoryKeyValueStore {
      fail = false;
      override async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
        if (this.fail && key.startsWith('rg1:assessment-current:')) throw new Error('injected cursor failure');
        return super.set(key, value, options);
      }
    }
    const store = new FailNextCursor();
    const repo = new AssessmentRepository(store);
    const scope = { mode: 'demo' as const };
    const first = assessRelease(healthyContext(), { now: NOW });
    await repo.save(scope, first, summarizeAssessment(first));

    const changed = assessRelease(healthyContext({ issues: [issue('REL-1')] }), { now: NOW });
    store.fail = true;
    await expect(repo.save(scope, changed, summarizeAssessment(changed))).rejects.toThrow('injected cursor failure');
    store.fail = false;
    expect((await repo.getLatest(scope, 'REL', '10001'))?.assessmentId).toBe(first.assessmentId);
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

import { computeDecisionLeafHash, GENESIS_HASH, merkleTreeHash } from '../core/transparency';
import type { DataSourceMode } from '../models/common';
import type { DecisionRecord } from '../models/decision';
import { buildKey, listAll, type KeyValueStore } from './kv';

const MAX_APPEND_ATTEMPTS = 5;

/**
 * Append-only Go/No-Go audit log. Each record gets a new key written with
 * "fail if exists" semantics, so earlier decisions can never be overwritten.
 */
export class DecisionRepository {
  constructor(private readonly store: KeyValueStore) {}

  private releasePrefix(mode: DataSourceMode, projectKey: string, releaseId: string): string {
    return `${buildKey('decision', mode, projectKey, releaseId)}:`;
  }

  /** Newest first. */
  async list(mode: DataSourceMode, projectKey: string, releaseId: string): Promise<DecisionRecord[]> {
    const items = await listAll<DecisionRecord>(this.store, this.releasePrefix(mode, projectKey, releaseId), 500);
    return items.map((i) => i.value).sort((a, b) => b.sequence - a.sequence);
  }

  /** Latest decision per release in a project. */
  async latestByRelease(mode: DataSourceMode, projectKey: string): Promise<Map<string, DecisionRecord>> {
    const items = await listAll<DecisionRecord>(this.store, `${buildKey('decision', mode, projectKey)}:`, 2000);
    const latest = new Map<string, DecisionRecord>();
    for (const { value } of items) {
      const current = latest.get(value.releaseId);
      if (!current || value.sequence > current.sequence) latest.set(value.releaseId, value);
    }
    return latest;
  }

  async append(
    record: Omit<DecisionRecord, 'id' | 'sequence' | 'previousHash' | 'leafHash' | 'merkleRoot'>,
  ): Promise<DecisionRecord> {
    const prefix = this.releasePrefix(record.mode, record.projectKey, record.releaseId);
    let lastTried = 0;
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
      const existing = await this.list(record.mode, record.projectKey, record.releaseId);
      const oldestFirst = [...existing].sort((a, b) => a.sequence - b.sequence);
      // Never reuse a sequence that was already contended, even if the listing lags behind writes.
      const sequence = Math.max((existing[0]?.sequence ?? 0) + 1, lastTried + 1);
      lastTried = sequence;
      const key = `${prefix}${String(sequence).padStart(6, '0')}`;

      const priorLeaves: string[] = [];
      let previousHash = GENESIS_HASH;
      for (const prior of oldestFirst) {
        const priorLeaf = prior.leafHash ?? computeDecisionLeafHash(prior, previousHash);
        priorLeaves.push(priorLeaf);
        previousHash = priorLeaf;
      }

      const candidate = { ...record, sequence, previousHash };
      const leafHash = computeDecisionLeafHash(candidate, previousHash);
      const merkleRoot = merkleTreeHash([...priorLeaves, leafHash]);
      const full: DecisionRecord = { ...candidate, id: key, leafHash, merkleRoot };
      if (await this.store.setIfAbsent(key, full)) return full;
    }
    throw new Error('Could not record the decision because of concurrent updates. Please retry.');
  }

  /** Demo-only: clears synthetic decisions when the demo workspace is reset. */
  async clearDemo(): Promise<number> {
    const items = await listAll(this.store, `${buildKey('decision', 'demo')}:`, 2000);
    for (const item of items) await this.store.delete(item.key);
    return items.length;
  }
}

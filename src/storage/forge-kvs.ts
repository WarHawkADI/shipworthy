import { kvs, WhereConditions } from '@forge/kvs';
import type { KeyValueStore, ListResult } from './kv';

/** Forge KVS-backed implementation (requires the `storage:app` scope). */
export class ForgeKvsStore implements KeyValueStore {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
    if (options?.ttlSeconds) {
      await kvs.set(key, value, { ttl: { value: Math.max(1, Math.round(options.ttlSeconds)), unit: 'SECONDS' } });
      return;
    }
    await kvs.set(key, value);
  }

  async setIfAbsent<T>(key: string, value: T): Promise<boolean> {
    try {
      await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch (error) {
      // KVS rejects the write when the key already exists; any other error is re-thrown.
      const existing = await kvs.get(key);
      if (existing !== undefined) return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }

  async listByPrefix<T>(prefix: string, options?: { limit?: number; cursor?: string }): Promise<ListResult<T>> {
    let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(Math.min(100, options?.limit ?? 100));
    if (options?.cursor) query = query.cursor(options.cursor);
    const page = await query.getMany<T>();
    return { items: page.results.map((r) => ({ key: r.key, value: r.value })), nextCursor: page.nextCursor };
  }
}

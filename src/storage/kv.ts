/**
 * Storage abstraction. Production uses Forge KVS (see forge-kvs.ts); tests and
 * the local UI preview use the in-memory implementation below.
 */
export interface StoredItem<T> {
  key: string;
  value: T;
}

export interface ListResult<T> {
  items: StoredItem<T>[];
  nextCursor?: string;
}

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void>;
  /** Writes only if the key does not exist. Returns false when the key was already taken. */
  setIfAbsent<T>(key: string, value: T): Promise<boolean>;
  delete(key: string): Promise<void>;
  listByPrefix<T>(prefix: string, options?: { limit?: number; cursor?: string }): Promise<ListResult<T>>;
}

const KEY_PREFIX = 'rg1';
const MAX_KEY_LENGTH = 500;

/** Restrict key segments to characters accepted by Forge storage keys. */
export function keySegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._#-]/g, '_');
  return cleaned.length > 0 ? cleaned : '_';
}

export function buildKey(...segments: string[]): string {
  const key = [KEY_PREFIX, ...segments.map(keySegment)].join(':');
  if (key.length > MAX_KEY_LENGTH) throw new Error('Storage key too long');
  return key;
}

export class MemoryKeyValueStore implements KeyValueStore {
  private readonly data = new Map<string, { value: unknown; expiresAt?: number }>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  private live(key: string): { value: unknown } | undefined {
    const entry = this.data.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.clock().getTime()) {
      this.data.delete(key);
      return undefined;
    }
    return entry;
  }

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.live(key);
    return entry ? (structuredClone(entry.value) as T) : undefined;
  }

  async set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<void> {
    this.data.set(key, {
      value: structuredClone(value),
      expiresAt: options?.ttlSeconds ? this.clock().getTime() + options.ttlSeconds * 1000 : undefined,
    });
  }

  async setIfAbsent<T>(key: string, value: T): Promise<boolean> {
    if (this.live(key)) return false;
    await this.set(key, value);
    return true;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async listByPrefix<T>(prefix: string, options?: { limit?: number; cursor?: string }): Promise<ListResult<T>> {
    const keys = [...this.data.keys()].filter((k) => k.startsWith(prefix) && this.live(k)).sort();
    const start = options?.cursor ? Number(options.cursor) : 0;
    const limit = options?.limit ?? 100;
    const page = keys.slice(start, start + limit);
    const items = page.map((key) => ({ key, value: structuredClone(this.data.get(key)?.value) as T }));
    const next = start + limit;
    return { items, nextCursor: next < keys.length ? String(next) : undefined };
  }

  /** Test helper. */
  size(): number {
    return this.data.size;
  }
}

/** Read every page for a prefix (bounded to protect against runaway loops). */
export async function listAll<T>(store: KeyValueStore, prefix: string, maxItems = 500): Promise<StoredItem<T>[]> {
  const items: StoredItem<T>[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.listByPrefix<T>(prefix, { limit: Math.min(100, maxItems - items.length), cursor });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && items.length < maxItems);
  return items;
}

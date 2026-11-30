import type { DemoStateReader } from '../integrations/demo/demo-provider';
import { DEMO_PATCHES } from '../integrations/demo/dataset';
import { buildKey, type KeyValueStore } from './kv';

interface DemoState {
  appliedPatches: string[];
  updatedAt?: string;
}

/** Persists which simulated remediation steps have been applied to the demo workspace. */
export class DemoStateRepository implements DemoStateReader {
  private readonly key = buildKey('demo', 'state');

  constructor(
    private readonly store: KeyValueStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async getAppliedPatches(): Promise<string[]> {
    const state = await this.store.get<DemoState>(this.key);
    return state?.appliedPatches ?? [];
  }

  async applyPatch(patchId: string): Promise<string[]> {
    if (!DEMO_PATCHES.some((p) => p.id === patchId)) throw new Error(`Unknown demo patch: ${patchId}`);
    const applied = new Set(await this.getAppliedPatches());
    applied.add(patchId);
    const next = [...applied].sort();
    await this.store.set<DemoState>(this.key, { appliedPatches: next, updatedAt: this.clock().toISOString() });
    return next;
  }

  async reset(): Promise<void> {
    await this.store.delete(this.key);
  }
}

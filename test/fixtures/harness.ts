import { DemoContextProvider } from '../../src/integrations/demo/demo-provider';
import type { ContextProvider } from '../../src/integrations/types';
import { StaticAccessControl } from '../../src/security/access';
import type { AccessControl } from '../../src/service/gatekeeper-service';
import { GatekeeperService } from '../../src/service/gatekeeper-service';
import { MemoryKeyValueStore } from '../../src/storage/kv';
import type { AppSettings } from '../../src/storage/settings';
import { NOW } from '../fixtures/context';

export interface Harness {
  store: MemoryKeyValueStore;
  clock: { now: Date; advance(ms: number): void };
  service(options?: { accountId?: string; access?: AccessControl; live?: (settings: AppSettings) => ContextProvider }): GatekeeperService;
}

/** Shared service wiring for integration tests: real engine, demo provider, in-memory storage. */
export function createHarness(): Harness {
  const clockState = {
    now: new Date(NOW),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
  };
  const clock = () => new Date(clockState.now);
  const store = new MemoryKeyValueStore(clock);
  return {
    store,
    clock: clockState,
    service: (options = {}) =>
      new GatekeeperService({
        store,
        clock,
        viewer: { accountId: 'accountId' in options ? options.accountId : 'user-1' },
        demoProvider: (state) => new DemoContextProvider(state, clock),
        liveProvider: options.live,
        access: options.access ?? new StaticAccessControl({ name: 'Test User' }),
      }),
  };
}

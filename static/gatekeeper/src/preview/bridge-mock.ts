/**
 * PREVIEW ONLY. Replaces @forge/bridge when the UI runs with `vite --mode preview`
 * (and in UI tests). Calls go through the real resolver handlers, service and
 * engine, backed by an in-memory store and the synthetic demo workspace.
 * Live data is unavailable here.
 */
import { createResolverHandlers } from '../../../../src/resolvers/handlers';
import { DemoContextProvider } from '../../../../src/integrations/demo/demo-provider';
import { StaticAccessControl } from '../../../../src/security/access';
import { GatekeeperService } from '../../../../src/service/gatekeeper-service';
import { MemoryKeyValueStore } from '../../../../src/storage/kv';

let store = new MemoryKeyValueStore();
const clock = (): Date => new Date();
const handlers = createResolverHandlers(
  () =>
    new GatekeeperService({
      store,
      clock,
      viewer: { accountId: 'preview-user', displayName: 'Preview user' },
      demoProvider: (state) => new DemoContextProvider(state, clock),
      access: new StaticAccessControl({ name: 'Alex Release-Manager' }),
    }),
);

/** Test helper: start from an empty workspace. */
export function resetPreviewState(): void {
  store = new MemoryKeyValueStore();
}

const params = new URLSearchParams(window.location.search);
const isPanel = params.get('module') === 'panel';
const latency = Number(params.get('latency') ?? (import.meta.env.MODE === 'test' ? 0 : 350));

// The hosted browser demo has no Jira site behind it, so first-time visitors start in the demo workspace.
if (import.meta.env.MODE !== 'test') {
  try {
    if (!window.localStorage.getItem('shipworthy:mode')) window.localStorage.setItem('shipworthy:mode', 'demo');
  } catch {
    // Storage can be blocked; the visitor can still switch to the demo workspace.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function invoke(functionKey: string, payload?: Record<string, unknown>): Promise<unknown> {
  const handle = handlers[functionKey];
  if (!handle) throw new Error(`Unknown resolver ${functionKey}`);
  if (latency > 0) await sleep(latency);
  return handle(payload ?? {}, {
    accountId: 'preview-user',
    extension: isPanel
      ? { type: 'jira:issuePanel', project: { key: 'PAY' }, issue: { key: 'PAY-201' } }
      : { type: 'jira:projectPage', project: { key: 'DEMO' } },
  });
}

type Listener = (update: { location: { pathname: string } }) => void;

function currentPath(): string {
  const hash = window.location.hash.replace(/^#/, '');
  return hash.startsWith('/') ? hash : '/';
}

export const view = {
  getContext: async () => ({
    moduleKey: isPanel ? 'shipworthy-issue-panel' : 'shipworthy-page',
    extension: isPanel ? { type: 'jira:issuePanel', issue: { key: 'PAY-201' }, project: { key: 'PAY' } } : { type: 'jira:projectPage', project: { key: 'DEMO' } },
    siteUrl: window.location.origin,
    accountId: 'preview-user',
  }),
  theme: {
    enable: async () => {
      document.documentElement.setAttribute('data-color-mode', params.get('theme') === 'dark' ? 'dark' : 'light');
    },
  },
  createHistory: async () => {
    const listeners = new Set<Listener>();
    window.addEventListener('hashchange', () => listeners.forEach((l) => l({ location: { pathname: currentPath() } })));
    return {
      get location() {
        return { pathname: currentPath() };
      },
      push(path: string) {
        window.location.hash = path;
      },
      listen(listener: Listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  },
};

export const router = {
  open: async (location: string | { target: string; issueKey?: string }) => {
    const url = typeof location === 'string' ? location : `https://example.atlassian.net/browse/${location.issueKey ?? ''}`;
    console.info('[preview] router.open', url);
  },
  navigate: async (location: unknown) => {
    console.info('[preview] router.navigate', location);
  },
};

export function showFlag(options: { title?: string; description?: string }) {
  if (import.meta.env.MODE !== 'test') console.info('[preview] flag', options.title, options.description ?? '');
  return { close: async () => true };
}

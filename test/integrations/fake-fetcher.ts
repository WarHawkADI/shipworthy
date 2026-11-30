import type { Route } from '@forge/api';
import type { ProductFetcher } from '../../src/integrations/fetcher';
import type { HttpResponseLike, RetryOptions } from '../../src/integrations/http';

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponseLike {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

export interface RecordedCall {
  product: 'jira' | 'confluence' | 'twg';
  path: string;
  method: string;
  body?: unknown;
}

type Handler = (path: string, method: string, body: unknown) => HttpResponseLike | Promise<HttpResponseLike>;
type GraphHandler = (query: string, variables: Record<string, unknown>) => HttpResponseLike | Promise<HttpResponseLike>;

/** Test double for the user-context product fetcher; records every call for assertions. */
export class FakeFetcher implements ProductFetcher {
  readonly calls: RecordedCall[] = [];

  constructor(
    private readonly handlers: { jira?: Handler; confluence?: Handler; twg?: GraphHandler },
  ) {}

  private static pathOf(route: Route): string {
    return (route as unknown as { value: string }).value;
  }

  async requestJira(path: Route, init?: { method?: string; body?: string }): Promise<HttpResponseLike> {
    const p = FakeFetcher.pathOf(path);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    this.calls.push({ product: 'jira', path: p, method, body });
    if (!this.handlers.jira) return jsonResponse(404, { errorMessages: ['not found'] });
    return this.handlers.jira(p, method, body);
  }

  async requestConfluence(path: Route, init?: { method?: string }): Promise<HttpResponseLike> {
    const p = FakeFetcher.pathOf(path);
    this.calls.push({ product: 'confluence', path: p, method: init?.method ?? 'GET' });
    if (!this.handlers.confluence) return jsonResponse(403, { message: 'not installed' });
    return this.handlers.confluence(p, init?.method ?? 'GET', undefined);
  }

  async requestTeamworkGraph(query: string, variables: Record<string, unknown> = {}): Promise<HttpResponseLike> {
    this.calls.push({ product: 'twg', path: query.slice(0, 60), method: 'POST', body: variables });
    if (!this.handlers.twg) return jsonResponse(200, { data: null, errors: [{ message: 'Feature unavailable', extensions: { code: 'FEATURE_UNAVAILABLE' } }] });
    return this.handlers.twg(query, variables);
  }
}

export const noWaitRetry = (sleeps: number[] = []): RetryOptions => ({
  maxRetries: 3,
  baseDelayMs: 100,
  maxDelayMs: 5000,
  sleep: async (ms) => {
    sleeps.push(ms);
  },
});

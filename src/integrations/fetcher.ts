import type { Route } from '@forge/api';
import type { HttpResponseLike } from './http';

/**
 * Product access used by live adapters. In Forge it is backed by
 * `api.asUser()` so every call is evaluated with the invoking user's
 * permissions; tests inject recorded responses.
 */
export interface ProductFetcher {
  requestJira(path: Route, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<HttpResponseLike>;
  requestConfluence(path: Route, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<HttpResponseLike>;
  requestTeamworkGraph(query: string, variables?: Record<string, unknown>): Promise<HttpResponseLike>;
}

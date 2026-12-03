import type { EvidenceSource } from '../models/common';

/** Minimal response surface shared by Forge product fetch APIs and test doubles. */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  statusText?: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export class IntegrationError extends Error {
  constructor(
    message: string,
    readonly source: EvidenceSource,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'IntegrationError';
  }

  get isAuthorization(): boolean {
    return this.status === 401 || this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
  /** Time left in the invocation's budget. Retries that would sleep past it are skipped. */
  remainingMs?: () => number;
}

export const DEFAULT_RETRY: RetryOptions = {
  maxRetries: 3,
  baseDelayMs: 400,
  maxDelayMs: 5_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Time kept free after a retry sleep so the retried request and the response can still complete. */
const RETRY_RESERVE_MS = 2_000;

/** Whether a new request may start with enough time left for a response. */
export function hasRequestBudget(options: RetryOptions, reserveMs = RETRY_RESERVE_MS): boolean {
  return options.remainingMs === undefined || options.remainingMs() >= reserveMs;
}

/** Parse a Retry-After header given in seconds or as an HTTP date. */
export function retryAfterMs(header: string | null, now: number = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return undefined;
}

/**
 * Retry rate-limited (429) and temporarily unavailable (503) responses with
 * exponential backoff, honouring Retry-After when present. When a time budget is
 * set, a retry that would not finish within it is skipped and the throttled
 * response is returned, so the caller can report partial evidence instead of the
 * platform stopping the invocation.
 */
export async function requestWithRetry(
  send: () => Promise<HttpResponseLike>,
  options: RetryOptions = DEFAULT_RETRY,
  shouldRetry: (status: number) => boolean = (status) => status === 429 || status === 503,
): Promise<HttpResponseLike> {
  for (let attempt = 0; ; attempt++) {
    const response = await send();
    if (!shouldRetry(response.status) || attempt >= options.maxRetries) return response;
    const backoff = options.baseDelayMs * 2 ** attempt;
    const wait = Math.min(options.maxDelayMs, retryAfterMs(response.headers.get('Retry-After')) ?? backoff);
    if (options.remainingMs && options.remainingMs() - wait < RETRY_RESERVE_MS) return response;
    await options.sleep(wait);
  }
}

export async function readJson<T>(response: HttpResponseLike, source: EvidenceSource): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new IntegrationError(`${source} returned a response that is not valid JSON`, source, response.status);
  }
}

/** Throw a typed error for non-2xx responses, keeping the body out of user-facing text. */
export async function ensureOk(response: HttpResponseLike, source: EvidenceSource, what: string): Promise<void> {
  if (response.ok) return;
  let detail: string;
  try {
    const body = (await response.json()) as { errorMessages?: string[]; message?: string };
    detail = body.errorMessages?.[0] ?? body.message ?? '';
  } catch {
    detail = '';
  }
  throw new IntegrationError(
    `${what} failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    source,
    response.status,
  );
}

/** Run async work with bounded concurrency, preserving input order in the result. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T, index);
    }
  });
  await Promise.all(workers);
  return results;
}

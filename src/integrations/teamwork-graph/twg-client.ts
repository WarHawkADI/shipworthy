import type { ProductFetcher } from '../fetcher';
import { DEFAULT_RETRY, hasRequestBudget, IntegrationError, readJson, requestWithRetry, type RetryOptions } from '../http';

export interface GraphQLErrorLike {
  message?: string;
  path?: unknown[];
  extensions?: { code?: string; statusCode?: number; errorType?: string; classification?: string };
}

export interface GraphQLResult<T> {
  data?: T | null;
  errors?: GraphQLErrorLike[];
}

interface Connection<N> {
  edges?: Array<{ node?: N | null } | null> | null;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } | null;
}

export interface ConnectionResult<N> {
  nodes: N[];
  /** Field-level errors returned alongside data (partial results). */
  partialErrors: GraphQLErrorLike[];
  truncated: boolean;
}

/** Error codes meaning the feature or query is not set up for this app/site rather than a transient failure. */
export const CONFIGURATION_ERROR_CODES = new Set([
  'FEATURE_UNAVAILABLE',
  'QUERY_NOT_FOUND',
  'QUERY_NOT_ACTIVE',
  'NOT_OWNER',
  'INSTALLATION_NOT_FOUND',
  'QUERY_MALFORMED',
]);

export class TeamworkGraphError extends IntegrationError {
  constructor(message: string, status?: number, code?: string) {
    super(message, 'teamwork-graph', status, code);
    this.name = 'TeamworkGraphError';
  }

  get isConfiguration(): boolean {
    return this.isAuthorization || (this.code !== undefined && CONFIGURATION_ERROR_CODES.has(this.code));
  }
}

function firstError(errors: GraphQLErrorLike[] | undefined): GraphQLErrorLike | undefined {
  return errors?.find(Boolean);
}

/**
 * Client for the Teamwork Graph GraphQL endpoint (`/graphql/twg`).
 * GraphQL reports failures inside HTTP 200 responses, so every response is
 * inspected for `errors` and a null target field.
 */
export class TeamworkGraphClient {
  constructor(
    private readonly fetcher: Pick<ProductFetcher, 'requestTeamworkGraph'>,
    private readonly retry: RetryOptions = DEFAULT_RETRY,
  ) {}

  async execute<T>(query: string, variables: Record<string, unknown>): Promise<GraphQLResult<T>> {
    // Rate limits (429) apply to the whole request and are retried; 5xx are not retried.
    const response = await requestWithRetry(() => this.fetcher.requestTeamworkGraph(query, variables), this.retry, (s) => s === 429);
    if (!response.ok) {
      throw new TeamworkGraphError(`Teamwork Graph request failed (HTTP ${response.status})`, response.status);
    }
    return readJson<GraphQLResult<T>>(response, 'teamwork-graph');
  }

  /** Follow a Relay connection until `hasNextPage` is false or `maxPages` is reached. */
  async collectConnection<N>(
    query: string,
    variables: Record<string, unknown>,
    field: string,
    maxPages = 4,
  ): Promise<ConnectionResult<N>> {
    const nodes: N[] = [];
    const partialErrors: GraphQLErrorLike[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      if (!hasRequestBudget(this.retry)) return { nodes, partialErrors, truncated: true };
      const result = await this.execute<Record<string, Connection<N> | null>>(query, { ...variables, after });
      const connection = result.data?.[field];
      if (!connection) {
        const err = firstError(result.errors);
        throw new TeamworkGraphError(
          err?.message ? `Teamwork Graph: ${err.message}` : `Teamwork Graph returned no data for ${field}`,
          err?.extensions?.statusCode,
          err?.extensions?.code ?? err?.extensions?.errorType,
        );
      }
      if (result.errors?.length) partialErrors.push(...result.errors);
      for (const edge of connection.edges ?? []) {
        if (edge?.node) nodes.push(edge.node);
      }
      // Pages can hold fewer rows than requested because of permission filtering,
      // so the loop is driven by hasNextPage only.
      if (!connection.pageInfo?.hasNextPage || !connection.pageInfo.endCursor) {
        return { nodes, partialErrors, truncated: false };
      }
      after = connection.pageInfo.endCursor;
    }
    return { nodes, partialErrors, truncated: true };
  }

  /** Execute a registered (persisted) Cypher query and return the hydrated objects of one column. */
  async persistedColumn<T>(
    query: string,
    queryKey: string,
    queryParams: Record<string, unknown>,
    column: string,
    maxPages = 4,
  ): Promise<ConnectionResult<T>> {
    type Row = { columns?: Array<{ key?: string; value?: { __typename?: string; data?: T | null } | null }> };
    const rows = await this.collectConnection<Row>(query, { queryKey, queryParams }, 'customQuery', maxPages);
    const nodes: T[] = [];
    for (const row of rows.nodes) {
      for (const col of row.columns ?? []) {
        if (col.key === column && col.value?.data) nodes.push(col.value.data);
      }
    }
    return { nodes, partialErrors: rows.partialErrors, truncated: rows.truncated };
  }
}

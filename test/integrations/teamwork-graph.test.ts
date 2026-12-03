import { describe, expect, it } from 'vitest';
import { TeamworkGraphClient, TeamworkGraphError } from '../../src/integrations/teamwork-graph/twg-client';
import { TeamworkGraphCollector } from '../../src/integrations/teamwork-graph/twg-collector';
import { PERSISTED_VULNERABILITIES_QUERY, PULL_REQUESTS_QUERY } from '../../src/integrations/teamwork-graph/queries';
import { issue, NOW } from '../fixtures/context';
import { FakeFetcher, jsonResponse, noWaitRetry } from './fake-fetcher';

const connection = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({
  edges: nodes.map((node) => ({ node })),
  pageInfo: { hasNextPage, endCursor },
});

describe('Teamwork Graph client', () => {
  it('raises a typed error when GraphQL reports an error inside an HTTP 200 response', async () => {
    const fetcher = new FakeFetcher({
      twg: () => jsonResponse(200, { data: { customQuery: null }, errors: [{ message: 'No persisted query', extensions: { code: 'QUERY_NOT_FOUND' } }] }),
    });
    const client = new TeamworkGraphClient(fetcher, noWaitRetry());
    const error = await client.persistedColumn(PERSISTED_VULNERABILITIES_QUERY, 'key-1', { issueAri: 'ari' }, 'vuln').catch((e) => e);
    expect(error).toBeInstanceOf(TeamworkGraphError);
    expect((error as TeamworkGraphError).code).toBe('QUERY_NOT_FOUND');
    expect((error as TeamworkGraphError).isConfiguration).toBe(true);
  });

  it('follows pagination using hasNextPage and endCursor', async () => {
    const seenCursors: unknown[] = [];
    const fetcher = new FakeFetcher({
      twg: (_q, vars) => {
        seenCursors.push(vars.after);
        return vars.after === undefined
          ? jsonResponse(200, { data: { jiraWorkItemLinkedExternalPullRequests: connection([{ id: 'pr-1' }], true, 'c1') } })
          : jsonResponse(200, { data: { jiraWorkItemLinkedExternalPullRequests: connection([{ id: 'pr-2' }]) } });
      },
    });
    const client = new TeamworkGraphClient(fetcher, noWaitRetry());
    const result = await client.collectConnection<{ id: string }>(PULL_REQUESTS_QUERY, { id: 'ari' }, 'jiraWorkItemLinkedExternalPullRequests');
    expect(result.nodes.map((n) => n.id)).toEqual(['pr-1', 'pr-2']);
    expect(seenCursors).toEqual([undefined, 'c1']);
    expect(result.truncated).toBe(false);
  });

  it('keeps partial data and records field errors', async () => {
    const fetcher = new FakeFetcher({
      twg: () =>
        jsonResponse(200, {
          data: { jiraWorkItemLinkedExternalPullRequests: connection([{ id: 'pr-1' }]) },
          errors: [{ message: 'provider timeout', path: ['jiraWorkItemLinkedExternalPullRequests', 'edges', 1] }],
        }),
    });
    const result = await new TeamworkGraphClient(fetcher, noWaitRetry()).collectConnection(PULL_REQUESTS_QUERY, { id: 'ari' }, 'jiraWorkItemLinkedExternalPullRequests');
    expect(result.nodes).toHaveLength(1);
    expect(result.partialErrors).toHaveLength(1);
  });

  it('backs off on HTTP 429 using Retry-After', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const fetcher = new FakeFetcher({
      twg: () => {
        calls++;
        return calls === 1
          ? jsonResponse(429, {}, { 'Retry-After': '2' })
          : jsonResponse(200, { data: { jiraWorkItemLinkedExternalPullRequests: connection([]) } });
      },
    });
    const result = await new TeamworkGraphClient(fetcher, noWaitRetry(sleeps)).collectConnection(PULL_REQUESTS_QUERY, { id: 'ari' }, 'jiraWorkItemLinkedExternalPullRequests');
    expect(result.nodes).toEqual([]);
    expect(sleeps).toEqual([2000]);
  });

  it('does not wait out a rate limit that would overrun the time budget', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const fetcher = new FakeFetcher({
      twg: () => {
        calls++;
        return jsonResponse(429, {}, { 'Retry-After': '2' });
      },
    });
    const client = new TeamworkGraphClient(fetcher, { ...noWaitRetry(sleeps), remainingMs: () => 3_000 });
    const error = await client.collectConnection(PULL_REQUESTS_QUERY, { id: 'ari' }, 'jiraWorkItemLinkedExternalPullRequests').catch((e) => e);
    expect(error).toMatchObject({ status: 429 });
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('stops Relay pagination when the first page exhausts the invocation budget', async () => {
    let remaining = 10_000;
    const fetcher = new FakeFetcher({
      twg: () => {
        remaining = 0;
        return jsonResponse(200, {
          data: {
            jiraWorkItemLinkedExternalPullRequests: connection([{ id: 'pr-1' }], true, 'next'),
          },
        });
      },
    });
    const client = new TeamworkGraphClient(fetcher, { ...noWaitRetry(), remainingMs: () => remaining });
    const result = await client.collectConnection<{ id: string }>(
      PULL_REQUESTS_QUERY,
      { id: 'ari' },
      'jiraWorkItemLinkedExternalPullRequests',
    );
    expect(result).toMatchObject({ nodes: [{ id: 'pr-1' }], truncated: true });
    expect(fetcher.calls).toHaveLength(1);
  });
});

describe('Teamwork Graph collector', () => {
  const issues = [issue('REL-1', { id: '101', statusCategory: 'indeterminate' }), issue('REL-2', { id: '102' })];
  const options = (queryKeys = {}) => ({ cloudId: 'cloud-1', queryKeys, maxIssues: 30, concurrency: 4, clock: () => NOW });

  it('maps documented Teamwork Graph objects into evidence and reports coverage honestly', async () => {
    const fetcher = new FakeFetcher({
      twg: (query, vars) => {
        const id = String(vars.id ?? (vars.queryParams as { issueAri?: string } | undefined)?.issueAri ?? '');
        if (query.includes('jiraWorkItemLinkedExternalPullRequests')) {
          const nodes = id.endsWith('/101')
            ? [{ __typename: 'ExternalPullRequest', id: 'ari:pr-1', displayId: '42', title: 'Add retries', status: 'OPEN', url: 'https://bitbucket.org/acme/core/pull-requests/42', lastUpdatedAt: '2026-11-30T00:00:00Z', provider: { name: 'Bitbucket' } }]
            : [];
          return jsonResponse(200, { data: { jiraWorkItemLinkedExternalPullRequests: connection(nodes) } });
        }
        if (query.includes('jiraWorkItemLinkedExternalDeployments')) {
          const nodes = id.endsWith('/102')
            ? [{ __typename: 'ExternalDeployment', id: 'ari:dep-1', displayName: 'core #12', state: 'FAILED', environment: { displayName: 'prod-eu', type: 'PRODUCTION' }, pipeline: { displayName: 'core' }, url: 'javascript:alert(1)' }]
            : [];
          return jsonResponse(200, { data: { jiraWorkItemLinkedExternalDeployments: connection(nodes) } });
        }
        if (query.includes('customQuery')) {
          return jsonResponse(200, {
            data: {
              customQuery: connection(
                id.endsWith('/101')
                  ? [{ columns: [{ key: 'vuln', value: { __typename: 'CypherQueryResultNode', data: { id: 'ari:v-1', externalId: 'CVE-2026-7777', displayName: 'RCE', type: 'CRITICAL', status: 'OPEN' } } }] }]
                  : [],
              ),
            },
          });
        }
        return jsonResponse(400, {});
      },
    });
    const collector = new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, noWaitRetry()), options({ vulnerabilities: 'vuln-key' }));
    const signals = await collector.collect(issues);

    expect(signals.pullRequests).toEqual([
      expect.objectContaining({ id: 'ari:pr-1', title: '#42 Add retries', status: 'OPEN', issueKeys: ['REL-1'], provider: 'Bitbucket' }),
    ]);
    expect(signals.deployments[0]).toMatchObject({ environmentType: 'production', state: 'FAILED', issueKeys: ['REL-2'], pipeline: 'core' });
    // Unsafe URLs from external data are dropped.
    expect(signals.deployments[0]?.url).toBeUndefined();
    expect(signals.vulnerabilities[0]).toMatchObject({ identifier: 'CVE-2026-7777', severity: 'critical', status: 'OPEN', issueKeys: ['REL-1'] });

    const state = Object.fromEntries(signals.coverage.map((c) => [c.category, c.state]));
    expect(state).toEqual({ pullRequests: 'complete', deployments: 'complete', vulnerabilities: 'complete', builds: 'not_configured' });
    // Every query used the documented ARI format for Jira work items.
    const ids = fetcher.calls.map((c) => (c.body as { id?: string }).id).filter(Boolean);
    expect(ids).toContain('ari:cloud:jira:cloud-1:issue/101');
  });

  it('marks categories not configured when Teamwork Graph is unavailable for the app', async () => {
    const collector = new TeamworkGraphCollector(new TeamworkGraphClient(new FakeFetcher({}), noWaitRetry()), options());
    const signals = await collector.collect(issues);
    const pr = signals.coverage.find((c) => c.category === 'pullRequests');
    expect(pr?.state).toBe('not_configured');
    expect(pr?.message).toContain('FEATURE_UNAVAILABLE');
  });

  it('reports partial coverage when some lookups fail', async () => {
    const fetcher = new FakeFetcher({
      twg: (query, vars) =>
        String(vars.id).endsWith('/102')
          ? jsonResponse(500, {})
          : jsonResponse(200, { data: { [query.includes('PullRequests') ? 'jiraWorkItemLinkedExternalPullRequests' : 'jiraWorkItemLinkedExternalDeployments']: connection([]) } }),
    });
    const signals = await new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, noWaitRetry()), options()).collect(issues);
    expect(signals.coverage.find((c) => c.category === 'pullRequests')?.state).toBe('partial');
  });

  it('cannot query without a site id and says so', async () => {
    const collector = new TeamworkGraphCollector(new TeamworkGraphClient(new FakeFetcher({}), noWaitRetry()), { ...options(), cloudId: undefined });
    const signals = await collector.collect(issues);
    expect(signals.coverage.every((c) => c.state === 'unavailable')).toBe(true);
  });

  it('stops starting lookups when the time budget runs low and reports the coverage as partial', async () => {
    const fetcher = new FakeFetcher({
      twg: (query) =>
        jsonResponse(200, { data: { [query.includes('PullRequests') ? 'jiraWorkItemLinkedExternalPullRequests' : 'jiraWorkItemLinkedExternalDeployments']: connection([]) } }),
    });
    let checks = 0;
    const remainingMs = () => (++checks <= 2 ? 10_000 : 1_000);
    const collector = new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, noWaitRetry()), { ...options(), concurrency: 1, remainingMs });
    const signals = await collector.collect(issues);
    expect(fetcher.calls).toHaveLength(2);
    const pr = signals.coverage.find((c) => c.category === 'pullRequests');
    expect(pr?.state).toBe('partial');
    expect(pr?.message).toContain('time limit for this request was reached after 1 of 2 work items');
    expect(signals.warnings).toContain('2 Teamwork Graph lookups did not run because the time limit for this request was reached.');
  });

  it('marks development signals unavailable when no time is left to query them', async () => {
    const fetcher = new FakeFetcher({});
    const collector = new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, noWaitRetry()), { ...options(), remainingMs: () => 0 });
    const signals = await collector.collect(issues);
    expect(fetcher.calls).toHaveLength(0);
    expect(signals.coverage.find((c) => c.category === 'deployments')).toMatchObject({ state: 'unavailable', message: expect.stringContaining('time limit') });
  });
});

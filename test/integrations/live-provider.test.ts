import { describe, expect, it } from 'vitest';
import { assessRelease } from '../../src/core/assessment';
import { ConfluenceClient, mentions, toRunbookEvidence } from '../../src/integrations/confluence/confluence-client';
import { IntegrationError } from '../../src/integrations/http';
import { JiraClient } from '../../src/integrations/jira/jira-client';
import { LiveContextProvider } from '../../src/integrations/jira/live-provider';
import { TeamworkGraphClient } from '../../src/integrations/teamwork-graph/twg-client';
import { TeamworkGraphCollector } from '../../src/integrations/teamwork-graph/twg-collector';
import { daysAgo, NOW, prov } from '../fixtures/context';
import { FakeFetcher, jsonResponse, noWaitRetry } from './fake-fetcher';

const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

function jiraIssue(id: string, key: string, status: [string, string], components: string[], links: unknown[] = [], assignee?: string) {
  return {
    id,
    key,
    fields: {
      summary: `Work ${key}`,
      status: { name: status[0], statusCategory: { key: status[1] } },
      priority: { name: 'Medium' },
      issuetype: { name: 'Story' },
      assignee: assignee ? { displayName: assignee } : null,
      components: components.map((name) => ({ name })),
      updated: daysAgo(1),
      issuelinks: links,
      project: { id: '100', key: 'REL', name: 'Release project' },
    },
  };
}

function jiraHandler(overrides: { searchStatus?: number } = {}) {
  return (path: string, method: string, body: unknown) => {
    if (path === '/rest/api/3/project/REL') return jsonResponse(200, { id: '100', key: 'REL', name: 'Release project' });
    if (path === '/rest/api/3/version/10001') return jsonResponse(200, { id: '10001', name: 'v3.0.0', projectId: 100, released: false, releaseDate: '2026-12-05' });
    if (path === '/rest/api/3/version/20002') return jsonResponse(200, { id: '20002', name: 'other', projectId: 999 });
    if (path.startsWith('/rest/api/3/project/REL/version?')) {
      return jsonResponse(200, { isLast: true, values: [{ id: '10001', name: 'v3.0.0', released: false }, { id: '10002', name: 'v2.9.0', archived: true }] });
    }
    if (path.startsWith('/rest/api/3/project/REL/components')) {
      return jsonResponse(200, [
        { id: '1', name: 'core-api', lead: { displayName: 'Core Lead', accountId: 'acc-1' } },
        { id: '2', name: 'billing' },
      ]);
    }
    if (path === '/rest/api/3/search/jql' && method === 'POST') {
      if (overrides.searchStatus) return jsonResponse(overrides.searchStatus, { errorMessages: ['No permission'] });
      const jql = (body as { jql: string }).jql;
      if (jql.startsWith('key in')) {
        return jsonResponse(200, { isLast: true, issues: [jiraIssue('900', 'OPS-9', ['In Progress', 'indeterminate'], [], [], 'Priya')] });
      }
      if (!(body as { nextPageToken?: string }).nextPageToken) {
        return jsonResponse(200, {
          isLast: false,
          nextPageToken: 'page-2',
          issues: [jiraIssue('101', 'REL-1', ['In Progress', 'indeterminate'], ['core-api'], [{ type: blocks, inwardIssue: { key: 'OPS-9', fields: { summary: 'Upgrade DB', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } } }])],
        });
      }
      return jsonResponse(200, { isLast: true, issues: [jiraIssue('102', 'REL-2', ['Done', 'done'], ['billing'])] });
    }
    return jsonResponse(404, { errorMessages: [`unexpected ${method} ${path}`] });
  };
}

const twgHandler = (query: string) => {
  if (query.includes('jiraWorkItemLinkedExternalPullRequests')) {
    return jsonResponse(200, { data: { jiraWorkItemLinkedExternalPullRequests: { edges: [], pageInfo: { hasNextPage: false } } } });
  }
  return jsonResponse(200, {
    data: {
      jiraWorkItemLinkedExternalDeployments: {
        edges: [{ node: { __typename: 'ExternalDeployment', id: 'd1', displayName: 'core #7', state: 'SUCCESSFUL', environment: { displayName: 'prod', type: 'PRODUCTION' } } }],
        pageInfo: { hasNextPage: false },
      },
    },
  });
};

const confluenceHandler = () =>
  jsonResponse(200, {
    totalSize: 2,
    _links: { base: 'https://acme.atlassian.net/wiki' },
    results: [
      { content: { id: '501', title: 'core-api runbook', _links: { webui: '/spaces/OPS/pages/501' } }, excerpt: 'Rollback steps for core-api', lastModified: daysAgo(200) },
      { content: { id: '502', title: 'Unrelated', _links: { webui: '/spaces/OPS/pages/502' } }, excerpt: 'payments wiki', lastModified: daysAgo(1) },
    ],
  });

function provider(fetcher: FakeFetcher) {
  const retry = noWaitRetry();
  return new LiveContextProvider(
    new JiraClient(fetcher, retry),
    new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, retry), { cloudId: 'cloud-1', queryKeys: {}, maxIssues: 30, concurrency: 4, clock: () => NOW }),
    new ConfluenceClient(fetcher, retry),
    { siteUrl: 'https://acme.atlassian.net', runbookLabel: 'runbook', maxIssues: 300, clock: () => NOW },
  );
}

describe('live context provider (Jira + Teamwork Graph + Confluence)', () => {
  it('lists unarchived releases and rejects versions from another project', async () => {
    const p = provider(new FakeFetcher({ jira: jiraHandler() }));
    const releases = await p.listReleases('REL');
    expect(releases.map((r) => r.name)).toEqual(['v3.0.0']);
    expect(await p.getRelease('REL', '20002')).toBeUndefined();
    expect((await p.getRelease('REL', '10001'))?.name).toBe('v3.0.0');
  });

  it('collects paginated issues, dependencies, components, dev signals and runbooks with honest coverage', async () => {
    const fetcher = new FakeFetcher({ jira: jiraHandler(), twg: twgHandler, confluence: confluenceHandler });
    const p = provider(fetcher);
    const release = (await p.getRelease('REL', '10001'))!;
    const ctx = await p.collect(release);

    expect(ctx.issues.map((i) => i.key)).toEqual(['REL-1', 'REL-2']);
    expect(ctx.dependencies).toEqual([expect.objectContaining({ blockerKey: 'OPS-9', blockedKey: 'REL-1', blockerAssigneeName: 'Priya' })]);
    expect(ctx.components.map((c) => [c.name, c.ownerName, c.health])).toEqual([
      ['billing', undefined, 'unknown'],
      ['core-api', 'Core Lead', 'unknown'],
    ]);
    expect(ctx.documents).toEqual([expect.objectContaining({ id: 'confluence-501', componentNames: ['core-api'], url: 'https://acme.atlassian.net/wiki/spaces/OPS/pages/501' })]);
    const state = Object.fromEntries(ctx.coverage.map((c) => [c.category, c.state]));
    expect(state).toMatchObject({
      issues: 'complete',
      dependencies: 'complete',
      components: 'partial',
      pullRequests: 'empty',
      deployments: 'complete',
      vulnerabilities: 'not_configured',
      builds: 'not_configured',
      documentation: 'complete',
    });

    // The JQL is bounded to the project and version.
    const search = fetcher.calls.find((c) => c.path === '/rest/api/3/search/jql');
    expect((search?.body as { jql: string }).jql).toBe('project = "REL" AND fixVersion = 10001 ORDER BY key ASC');

    const a = assessRelease(ctx, { now: NOW });
    expect(a.findings.some((f) => f.kind === 'open_blocker' && f.gating)).toBe(true);
    expect(a.findings.some((f) => f.kind === 'stale_runbook')).toBe(true);
    expect(a.findings.some((f) => f.kind === 'missing_runbook' && f.entities[0]?.key === 'billing')).toBe(true);
    expect(a.findings.some((f) => f.kind === 'unowned_component' && f.entities[0]?.key === 'billing')).toBe(true);
    expect(a.readiness.status).toBe('NO_GO');
    expect(a.mode).toBe('live');
  });

  it('marks runbooks not configured when Confluence is not connected', async () => {
    const p = provider(new FakeFetcher({ jira: jiraHandler(), twg: twgHandler }));
    const ctx = await p.collect((await p.getRelease('REL', '10001'))!);
    expect(ctx.coverage.find((c) => c.category === 'documentation')?.state).toBe('not_configured');
  });

  it('surfaces permission failures instead of producing a misleading assessment', async () => {
    const p = provider(new FakeFetcher({ jira: jiraHandler({ searchStatus: 403 }), twg: twgHandler }));
    const release = (await p.getRelease('REL', '10001'))!;
    await expect(p.collect(release)).rejects.toBeInstanceOf(IntegrationError);
  });

  it('records a search error as missing evidence when Jira is temporarily failing', async () => {
    const p = provider(new FakeFetcher({ jira: jiraHandler({ searchStatus: 500 }), twg: twgHandler }));
    const ctx = await p.collect((await p.getRelease('REL', '10001'))!);
    expect(ctx.coverage.find((c) => c.category === 'issues')?.state).toBe('error');
    const a = assessRelease(ctx, { now: NOW });
    expect(a.readiness.status).toBe('NEEDS_INVESTIGATION');
  });

  it('finds the releases of a work item for the issue panel', async () => {
    const fetcher = new FakeFetcher({
      jira: (path) =>
        path.startsWith('/rest/api/3/issue/REL-1')
          ? jsonResponse(200, {
              ...jiraIssue('101', 'REL-1', ['In Progress', 'indeterminate'], ['core-api']),
              fields: {
                ...jiraIssue('101', 'REL-1', ['In Progress', 'indeterminate'], ['core-api']).fields,
                fixVersions: [
                  { id: '9', name: 'old', released: true },
                  { id: '10001', name: 'v3.0.0', released: false },
                ],
              },
            })
          : jsonResponse(404, {}),
    });
    const lookup = await provider(fetcher).findIssueReleases('REL-1');
    expect(lookup?.projectKey).toBe('REL');
    expect(lookup?.releases.map((r) => r.id)).toEqual(['10001', '9']);
    expect(await provider(fetcher).findIssueReleases('REL-404')).toBeUndefined();
  });

  it('follows multi-hop transitive blocking dependencies up to depth 3 in live Jira', async () => {
    const fetcher = new FakeFetcher({
      jira: (path, method, body) => {
        if (path === '/rest/api/3/project/REL') return jsonResponse(200, { id: '100', key: 'REL', name: 'Release project' });
        if (path === '/rest/api/3/version/10001') return jsonResponse(200, { id: '10001', name: 'v3.0.0', projectId: 100, released: false });
        if (path.startsWith('/rest/api/3/project/REL/components')) return jsonResponse(200, []);
        if (path === '/rest/api/3/search/jql' && method === 'POST') {
          const jql = (body as { jql: string }).jql;
          if (jql.includes('OPS-9')) {
            return jsonResponse(200, {
              isLast: true,
              issues: [
                jiraIssue(
                  '900',
                  'OPS-9',
                  ['In Progress', 'indeterminate'],
                  [],
                  [{ type: blocks, inwardIssue: { key: 'INFRA-42', fields: { summary: 'Provision cluster', status: { name: 'To Do', statusCategory: { key: 'new' } } } } }],
                  'Priya',
                ),
              ],
            });
          }
          if (jql.includes('INFRA-42')) {
            return jsonResponse(200, {
              isLast: true,
              issues: [jiraIssue('901', 'INFRA-42', ['To Do', 'new'], [], [], 'Marco')],
            });
          }
          return jsonResponse(200, {
            isLast: true,
            issues: [
              jiraIssue(
                '101',
                'REL-1',
                ['In Progress', 'indeterminate'],
                [],
                [{ type: blocks, inwardIssue: { key: 'OPS-9', fields: { summary: 'Upgrade DB', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } } }],
              ),
            ],
          });
        }
        return jsonResponse(404, {});
      },
      twg: twgHandler,
      confluence: confluenceHandler,
    });
    const p = provider(fetcher);
    const ctx = await p.collect((await p.getRelease('REL', '10001'))!);
    expect(ctx.dependencies.map((d) => `${d.blockerKey}->${d.blockedKey}`).sort()).toEqual(['INFRA-42->OPS-9', 'OPS-9->REL-1']);
    const assessed = assessRelease(ctx, { now: NOW });
    expect(assessed.graph.maxDependencyDepth).toBe(2);
    expect(assessed.findings.some((f) => f.fingerprint === 'open_blocker:INFRA-42' && f.relatedIssueKeys.includes('REL-1'))).toBe(true);
  });
});

describe('Confluence runbook matching', () => {
  it('matches component names as whole tokens only', () => {
    expect(mentions('Runbook: refunds-api rollback', 'refunds-api')).toBe(true);
    expect(mentions('payments overview', 'pay')).toBe(false);
    expect(mentions('api', 'a')).toBe(false);
  });

  it('keeps release-level runbooks only when no components are in scope', () => {
    const pages = [{ id: '1', title: 'REL release runbook', excerpt: '', lastModified: daysAgo(3) }];
    expect(toRunbookEvidence(pages, [], ['REL'], prov('confluence'))).toHaveLength(1);
    expect(toRunbookEvidence(pages, ['core-api'], ['REL'], prov('confluence'))).toHaveLength(0);
  });

  it('rejects labels that could inject CQL', async () => {
    const client = new ConfluenceClient(new FakeFetcher({ confluence: confluenceHandler }), noWaitRetry());
    await expect(client.searchRunbooks('runbook" OR space = "SECRET')).rejects.toThrow('Invalid runbook label');
  });

  it('does not start requests when the invocation time budget is exhausted', async () => {
    const jiraCalls: string[] = [];
    const jira = new JiraClient(new FakeFetcher({
      jira: (path) => {
        jiraCalls.push(path);
        return jsonResponse(200, { isLast: true, issues: [] });
      },
    }), { ...noWaitRetry(), remainingMs: () => 0 });
    expect(await jira.searchIssues('project = REL', 300)).toEqual({ issues: [], truncated: true });
    expect(jiraCalls).toEqual([]);

    const confluenceFetcher = new FakeFetcher({ confluence: confluenceHandler });
    const confluence = new ConfluenceClient(confluenceFetcher, { ...noWaitRetry(), remainingMs: () => 0 });
    expect(await confluence.searchRunbooks('runbook')).toEqual({ pages: [], truncated: true });
    expect(confluenceFetcher.calls).toEqual([]);
  });

  it('stops Jira pagination if a previous page consumes the remaining budget', async () => {
    let remaining = 10_000;
    const fetcher = new FakeFetcher({
      jira: (_path, _method, body) => {
        if ((body as { nextPageToken?: string })?.nextPageToken) {
          return jsonResponse(200, { isLast: true, issues: [] });
        }
        remaining = 0;
        return jsonResponse(200, {
          isLast: false,
          nextPageToken: 'page-2',
          issues: [jiraIssue('101', 'REL-1', ['In Progress', 'indeterminate'], [])],
        });
      },
    });
    const jira = new JiraClient(fetcher, { ...noWaitRetry(), remainingMs: () => remaining });
    const result = await jira.searchIssues('project = REL', 300);
    expect(result.issues.map((issue) => issue.key)).toEqual(['REL-1']);
    expect(result.truncated).toBe(true);
    expect(fetcher.calls.filter((call) => call.product === 'jira')).toHaveLength(1);
  });
});

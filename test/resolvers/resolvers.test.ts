import { describe, expect, it } from 'vitest';
import { createResolverHandlers } from '../../src/resolvers/handlers';
import type { ContextProvider } from '../../src/integrations/types';
import type { ApiResult } from '../../src/service/contracts';
import { healthyContext } from '../fixtures/context';
import { createHarness } from '../fixtures/harness';

function setup(live?: ContextProvider) {
  const h = createHarness();
  const projectsSeen: string[] = [];
  const liveProvider = live
    ? () => ({
        ...live,
        listReleases: async (projectKey: string) => {
          projectsSeen.push(projectKey);
          return live.listReleases(projectKey);
        },
      })
    : undefined;
  const handlers = createResolverHandlers((identity) => h.service({ accountId: identity.accountId, live: liveProvider }));
  return { handlers, projectsSeen };
}

const fail = (result: ApiResult<unknown>) => {
  expect(result.ok).toBe(false);
  return (result as { ok: false; error: { code: string; message: string } }).error;
};

const liveProvider: ContextProvider = {
  mode: 'live',
  listReleases: async () => [healthyContext().release],
  getRelease: async (_p, id) => (id === '10001' ? healthyContext().release : undefined),
  collect: async () => healthyContext(),
  findIssueReleases: async () => undefined,
};

describe('resolver input validation', () => {
  it.each([
    ['listReleases', { mode: 'production' }],
    ['assessRelease', { mode: 'demo', releaseId: '../../etc/passwd' }],
    ['assessRelease', { mode: 'live', releaseId: '10001; DROP' }],
    ['getIssueRisk', { mode: 'demo', issueKey: 'not an issue' }],
    ['recordDecision', { mode: 'demo', releaseId: 'demo-2.4.0', decision: 'MAYBE', justification: 'long enough text' }],
    ['recordDecision', { mode: 'demo', releaseId: 'demo-2.4.0', decision: 'GO', justification: 'long enough text', expectedAssessmentId: '../../bad' }],
    ['applyDemoPatch', { patchId: '<script>' }],
  ])('%s rejects %j', async (fn, payload) => {
    const { handlers } = setup(liveProvider);
    const error = fail(await handlers[fn]!(payload, { accountId: 'u1', extension: { project: { key: 'REL' } } }));
    expect(error.code).toBe('VALIDATION');
  });

  it('rejects non-object payloads', async () => {
    const { handlers } = setup();
    expect(fail(await handlers.bootstrap!('demo', {})).code).toBe('VALIDATION');
    expect(fail(await handlers.bootstrap!([1, 2], {})).code).toBe('VALIDATION');
  });
});

describe('resolver behaviour', () => {
  it('uses the project from the trusted Forge context, not the browser payload', async () => {
    const { handlers, projectsSeen } = setup(liveProvider);
    const result = await handlers.listReleases!({ mode: 'live', projectKey: 'SECRET' }, { accountId: 'u1', extension: { project: { key: 'REL' } } });
    expect(result.ok).toBe(true);
    expect(projectsSeen).toEqual(['REL']);
  });

  it('requires a signed-in user for live data', async () => {
    const { handlers } = setup(liveProvider);
    const error = fail(await handlers.assessRelease!({ mode: 'live', releaseId: '10001' }, { extension: { project: { key: 'REL' } } }));
    expect(error.code).toBe('FORBIDDEN');
  });

  it('returns the demo dashboard and a full assessment through the envelope', async () => {
    const { handlers } = setup();
    const list = await handlers.listReleases!({ mode: 'demo' }, { accountId: 'u1' });
    expect(list.ok && (list.data as { releases: unknown[] }).releases).toHaveLength(2);
    const assessed = await handlers.assessRelease!({ mode: 'demo', releaseId: 'demo-2.4.0' }, { accountId: 'u1' });
    expect(assessed.ok).toBe(true);
    const cached = await handlers.getAssessment!({ mode: 'demo', releaseId: 'demo-2.4.0' }, { accountId: 'u1' });
    expect(cached.ok && (cached.data as { fromCache: boolean }).fromCache).toBe(true);
  });

  it('never leaks internal error details', async () => {
    const broken: ContextProvider = { ...liveProvider, collect: async () => { throw new Error('socket hang up at 10.0.0.12:443 token=abc'); } };
    const { handlers } = setup(broken);
    const error = fail(await handlers.assessRelease!({ mode: 'live', releaseId: '10001' }, { accountId: 'u1', extension: { project: { key: 'REL' } } }));
    expect(error.code).toBe('INTERNAL');
    expect(error.message).not.toContain('token');
    expect(error.message).not.toContain('10.0.0.12');
  });

  it('reports unknown releases as not found', async () => {
    const { handlers } = setup(liveProvider);
    const error = fail(await handlers.assessRelease!({ mode: 'live', releaseId: '99999' }, { accountId: 'u1', extension: { project: { key: 'REL' } } }));
    expect(error.code).toBe('NOT_FOUND');
  });
});

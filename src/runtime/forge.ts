import api, { getAppContext } from '@forge/api';
import { ConfluenceClient } from '../integrations/confluence/confluence-client';
import { DemoContextProvider } from '../integrations/demo/demo-provider';
import type { ProductFetcher } from '../integrations/fetcher';
import { DEFAULT_RETRY, type HttpResponseLike, type RetryOptions } from '../integrations/http';
import { JiraClient } from '../integrations/jira/jira-client';
import { LiveContextProvider } from '../integrations/jira/live-provider';
import { TeamworkGraphClient } from '../integrations/teamwork-graph/twg-client';
import { TeamworkGraphCollector } from '../integrations/teamwork-graph/twg-collector';
import { JiraAccessControl } from '../security/access';
import type { InvocationIdentity } from '../service/contracts';
import { GatekeeperService } from '../service/gatekeeper-service';
import { ForgeKvsStore } from '../storage/forge-kvs';

export type { InvocationIdentity } from '../service/contracts';

/** Product access as the invoking user; Jira, Confluence and Teamwork Graph enforce their permissions. */
export function userFetcher(): ProductFetcher {
  const user = api.asUser();
  return {
    requestJira: async (path, init) => (await user.requestJira(path, init)) as unknown as HttpResponseLike,
    requestConfluence: async (path, init) => (await user.requestConfluence(path, init)) as unknown as HttpResponseLike,
    requestTeamworkGraph: async (query, variables) => (await user.requestTeamworkGraph(query, variables)) as unknown as HttpResponseLike,
  };
}

export function resolveCloudId(explicit?: string): string | undefined {
  try {
    return getAppContext().installation?.contexts?.find((c) => c.cloudId)?.cloudId ?? explicit;
  } catch {
    return explicit;
  }
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= min && raw <= max ? raw : fallback;
}

export interface ForgeServiceOptions {
  /**
   * Time this invocation may spend collecting evidence. It must stay below the
   * Forge runtime limit (25 s for UI resolvers, 55 s for actions) so slow or
   * rate-limited sources degrade to partial evidence instead of a failed request.
   */
  timeBudgetMs?: number;
}

/** Build the shared service for one Forge invocation. */
export function createForgeService(identity: InvocationIdentity, options: ForgeServiceOptions = {}): GatekeeperService {
  const clock = (): Date => new Date();
  const startedAt = Date.now();
  const budgetMs = options.timeBudgetMs ?? 20_000;
  const remainingMs = (): number => budgetMs - (Date.now() - startedAt);
  const retry: RetryOptions = { ...DEFAULT_RETRY, remainingMs };
  const fetcher = userFetcher();
  const jira = new JiraClient(fetcher, retry);
  const cloudId = resolveCloudId(identity.cloudId);
  return new GatekeeperService({
    store: new ForgeKvsStore(),
    clock,
    viewer: { accountId: identity.accountId },
    evidenceRevision: JSON.stringify({
      vulnerabilities: process.env.TWG_QUERY_KEY_VULNERABILITIES || null,
      builds: process.env.TWG_QUERY_KEY_BUILDS || null,
      twgMaxIssues: envNumber('TWG_MAX_ISSUES', 30, 1, 100),
      releaseMaxIssues: envNumber('MAX_RELEASE_ISSUES', 300, 10, 1000),
    }),
    demoProvider: (state) => new DemoContextProvider(state, clock),
    liveProvider: (settings) =>
      new LiveContextProvider(
        jira,
        new TeamworkGraphCollector(new TeamworkGraphClient(fetcher, retry), {
          cloudId,
          queryKeys: {
            vulnerabilities: process.env.TWG_QUERY_KEY_VULNERABILITIES || undefined,
            builds: process.env.TWG_QUERY_KEY_BUILDS || undefined,
          },
          maxIssues: envNumber('TWG_MAX_ISSUES', 30, 1, 100),
          concurrency: 8,
          clock,
          remainingMs,
        }),
        new ConfluenceClient(fetcher, retry),
        { siteUrl: identity.siteUrl, runbookLabel: settings.runbookLabel, maxIssues: envNumber('MAX_RELEASE_ISSUES', 300, 10, 1000), clock },
      ),
    access: new JiraAccessControl(jira),
  });
}

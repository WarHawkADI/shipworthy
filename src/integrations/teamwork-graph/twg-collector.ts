import type { Provenance } from '../../models/common';
import type {
  BuildEvidence,
  CategoryCoverage,
  DeploymentEvidence,
  EnvironmentType,
  EvidenceCategory,
  IssueEvidence,
  PipelineState,
  PullRequestEvidence,
  PullRequestStatus,
  VulnerabilityEvidence,
} from '../../models/evidence';
import { normalizeVulnerabilitySeverity, normalizeVulnerabilityStatus } from '../../core/normalize';
import { asString, isConsentError, safeHttpUrl } from '../../utils/safety';
import { plural } from '../../utils/text';
import { mapLimit } from '../http';
import {
  DEPLOYMENTS_QUERY,
  PERSISTED_BUILDS_QUERY,
  PERSISTED_CYPHER,
  PERSISTED_VULNERABILITIES_QUERY,
  PULL_REQUESTS_QUERY,
  issueAri,
} from './queries';
import { TeamworkGraphError, type ConnectionResult, type TeamworkGraphClient } from './twg-client';

export interface TwgCollectorOptions {
  cloudId?: string;
  queryKeys: { vulnerabilities?: string; builds?: string };
  /** Maximum release issues for which development signals are fetched. */
  maxIssues: number;
  concurrency: number;
  clock: () => Date;
  /** Time left in the invocation's budget. Lookups that cannot finish in time are not started. */
  remainingMs?: () => number;
}

/** A lookup is only started when at least this much of the time budget is left. */
const MIN_LOOKUP_BUDGET_MS = 3_000;

export interface DevSignals {
  pullRequests: PullRequestEvidence[];
  deployments: DeploymentEvidence[];
  vulnerabilities: VulnerabilityEvidence[];
  builds: BuildEvidence[];
  coverage: CategoryCoverage[];
  warnings: string[];
}

type DevCategory = Extract<EvidenceCategory, 'pullRequests' | 'deployments' | 'vulnerabilities' | 'builds'>;

interface Outcome {
  category: DevCategory;
  error?: unknown;
  /** Not started because the time budget was nearly used up. */
  skipped?: boolean;
  truncated: boolean;
  partialErrors: number;
}

const PR_STATUSES: ReadonlySet<PullRequestStatus> = new Set(['OPEN', 'DRAFT', 'MERGED', 'DECLINED', 'UNKNOWN']);
const PIPELINE_STATES: ReadonlySet<PipelineState> = new Set([
  'SUCCESSFUL',
  'FAILED',
  'ROLLED_BACK',
  'IN_PROGRESS',
  'PENDING',
  'CANCELLED',
  'UNKNOWN',
]);

function pipelineState(value: unknown): PipelineState {
  const v = typeof value === 'string' ? value.toUpperCase() : '';
  return PIPELINE_STATES.has(v as PipelineState) ? (v as PipelineState) : 'UNKNOWN';
}

function environmentType(value: unknown): EnvironmentType {
  switch (typeof value === 'string' ? value.toUpperCase() : '') {
    case 'PRODUCTION':
      return 'production';
    case 'STAGING':
      return 'staging';
    case 'TESTING':
      return 'testing';
    case 'DEVELOPMENT':
      return 'development';
    default:
      return 'unmapped';
  }
}

interface TwgNode {
  __typename?: string;
  id?: unknown;
  [field: string]: unknown;
}

const providerName = (node: TwgNode): string | undefined => asString((node.provider as { name?: unknown } | undefined)?.name);

export function mapPullRequest(node: TwgNode, issueKey: string, provenance: Provenance): PullRequestEvidence | undefined {
  const id = asString(node.id);
  if (!id || (node.__typename && node.__typename !== 'ExternalPullRequest')) return undefined;
  const status = typeof node.status === 'string' ? node.status.toUpperCase() : 'UNKNOWN';
  const displayId = asString(node.displayId);
  const title = asString(node.title) ?? 'Untitled pull request';
  return {
    id,
    title: displayId && !title.includes(displayId) ? `${displayId.startsWith('#') ? displayId : `#${displayId}`} ${title}` : title,
    status: PR_STATUSES.has(status as PullRequestStatus) ? (status as PullRequestStatus) : 'UNKNOWN',
    provider: providerName(node),
    url: safeHttpUrl(node.url),
    issueKeys: [issueKey],
    lastUpdated: asString(node.lastUpdatedAt),
    provenance,
  };
}

export function mapDeployment(node: TwgNode, issueKey: string, provenance: Provenance): DeploymentEvidence | undefined {
  const id = asString(node.id);
  if (!id || (node.__typename && node.__typename !== 'ExternalDeployment')) return undefined;
  const env = (node.environment ?? {}) as { displayName?: unknown; type?: unknown };
  const pipeline = asString((node.pipeline as { displayName?: unknown } | undefined)?.displayName);
  return {
    id,
    name: asString(node.displayName) ?? pipeline ?? 'Deployment',
    pipeline,
    environment: asString(env.displayName) ?? asString(env.type) ?? 'Unknown environment',
    environmentType: environmentType(env.type),
    state: pipelineState(node.state),
    provider: providerName(node),
    issueKeys: [issueKey],
    lastUpdated: asString(node.lastUpdatedAt),
    url: safeHttpUrl(node.url),
    provenance,
  };
}

export function mapVulnerability(node: TwgNode, issueKey: string, provenance: Provenance): VulnerabilityEvidence | undefined {
  const id = asString(node.id);
  if (!id) return undefined;
  const externalId = asString(node.externalId);
  return {
    id,
    identifier: externalId && /^(CVE|GHSA)-/i.test(externalId) ? externalId.toUpperCase() : undefined,
    title: asString(node.displayName) ?? externalId ?? 'Vulnerability',
    severity: normalizeVulnerabilitySeverity(asString(node.type)),
    status: normalizeVulnerabilityStatus(asString(node.status)),
    issueKeys: [issueKey],
    componentNames: [],
    provider: providerName(node),
    url: safeHttpUrl(node.url),
    introducedAt: asString(node.introducedAt),
    provenance,
  };
}

export function mapBuild(node: TwgNode, issueKey: string, provenance: Provenance): BuildEvidence | undefined {
  const id = asString(node.id);
  if (!id) return undefined;
  const buildNumber = typeof node.buildNumber === 'number' ? node.buildNumber : undefined;
  const pipeline = asString(node.pipelineId);
  return {
    id,
    name: asString(node.displayName) ?? (buildNumber !== undefined ? `Build #${buildNumber}` : 'Build'),
    pipeline,
    state: pipelineState(node.state),
    provider: providerName(node),
    issueKeys: [issueKey],
    lastUpdated: asString(node.lastUpdatedAt),
    url: safeHttpUrl(node.url),
    provenance,
  };
}

const LABELS: Record<DevCategory, string> = {
  pullRequests: 'pull requests',
  deployments: 'deployments',
  vulnerabilities: 'vulnerabilities',
  builds: 'builds',
};

function describeError(error: unknown): { configuration: boolean; message: string } {
  if (isConsentError(error)) {
    return {
      configuration: true,
      message: 'Teamwork Graph needs your consent. Open Release Gatekeeper in Jira once and allow access, then re-run the assessment.',
    };
  }
  if (error instanceof TeamworkGraphError) {
    return {
      configuration: error.isConfiguration,
      message: error.code ? `${error.message} (${error.code})` : error.message,
    };
  }
  return { configuration: false, message: error instanceof Error ? error.message : 'Unknown Teamwork Graph error' };
}

/**
 * Collects development signals for release issues from Teamwork Graph.
 * All calls run as the current user, so results respect their permissions.
 */
export class TeamworkGraphCollector {
  constructor(
    private readonly client: TeamworkGraphClient,
    private readonly options: TwgCollectorOptions,
  ) {}

  private prioritise(issues: IssueEvidence[]): IssueEvidence[] {
    return [...issues].sort((a, b) => {
      const aOpen = a.statusCategory !== 'done' ? 0 : 1;
      const bOpen = b.statusCategory !== 'done' ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return (b.updated ?? '').localeCompare(a.updated ?? '');
    });
  }

  async collect(issues: IssueEvidence[]): Promise<DevSignals> {
    const now = this.options.clock();
    const fetchedAt = now.toISOString();
    const provenance: Provenance = { source: 'teamwork-graph', fetchedAt, detail: 'Teamwork Graph API (as the current user)' };
    const result: DevSignals = { pullRequests: [], deployments: [], vulnerabilities: [], builds: [], coverage: [], warnings: [] };
    const categories: DevCategory[] = ['pullRequests', 'deployments', 'vulnerabilities', 'builds'];

    if (!this.options.cloudId) {
      for (const category of categories) {
        result.coverage.push({ category, state: 'unavailable', itemCount: 0, sources: ['teamwork-graph'], fetchedAt, message: 'The site identifier was not available, so Teamwork Graph could not be queried.' });
      }
      return result;
    }

    const eligible = issues.filter((i) => i.id);
    const selected = this.prioritise(eligible).slice(0, this.options.maxIssues);
    const capped = eligible.length > selected.length;
    const configured: Record<DevCategory, string | undefined> = {
      pullRequests: 'curated',
      deployments: 'curated',
      vulnerabilities: this.options.queryKeys.vulnerabilities,
      builds: this.options.queryKeys.builds,
    };

    const jobs: Array<{ category: DevCategory; issue: IssueEvidence }> = [];
    for (const issue of selected) {
      for (const category of categories) if (configured[category]) jobs.push({ category, issue });
    }

    const cloudId = this.options.cloudId;
    const remainingMs = this.options.remainingMs;
    // Jobs are ordered by work item priority, so a tight time budget still covers the most important work items.
    const outcomes = await mapLimit(jobs, this.options.concurrency, async ({ category, issue }): Promise<Outcome> => {
      if (remainingMs && remainingMs() < MIN_LOOKUP_BUDGET_MS) return { category, skipped: true, truncated: false, partialErrors: 0 };
      const ari = issueAri(cloudId, issue.id as string);
      try {
        let res: ConnectionResult<TwgNode>;
        switch (category) {
          case 'pullRequests':
            res = await this.client.collectConnection<TwgNode>(PULL_REQUESTS_QUERY, { id: ari }, 'jiraWorkItemLinkedExternalPullRequests');
            for (const n of res.nodes) {
              const pr = mapPullRequest(n, issue.key, provenance);
              if (pr) result.pullRequests.push(pr);
            }
            break;
          case 'deployments':
            res = await this.client.collectConnection<TwgNode>(DEPLOYMENTS_QUERY, { id: ari }, 'jiraWorkItemLinkedExternalDeployments');
            for (const n of res.nodes) {
              const d = mapDeployment(n, issue.key, provenance);
              if (d) result.deployments.push(d);
            }
            break;
          case 'vulnerabilities':
            res = await this.client.persistedColumn<TwgNode>(
              PERSISTED_VULNERABILITIES_QUERY,
              configured.vulnerabilities as string,
              { issueAri: ari },
              PERSISTED_CYPHER.vulnerabilities.column,
            );
            for (const n of res.nodes) {
              const v = mapVulnerability(n, issue.key, provenance);
              if (v) result.vulnerabilities.push(v);
            }
            break;
          case 'builds':
            res = await this.client.persistedColumn<TwgNode>(
              PERSISTED_BUILDS_QUERY,
              configured.builds as string,
              { issueAri: ari },
              PERSISTED_CYPHER.builds.column,
            );
            for (const n of res.nodes) {
              const b = mapBuild(n, issue.key, provenance);
              if (b) result.builds.push(b);
            }
            break;
        }
        return { category, truncated: res.truncated, partialErrors: res.partialErrors.length };
      } catch (error) {
        return { category, error, truncated: false, partialErrors: 0 };
      }
    });

    const counts: Record<DevCategory, number> = {
      pullRequests: result.pullRequests.length,
      deployments: result.deployments.length,
      vulnerabilities: result.vulnerabilities.length,
      builds: result.builds.length,
    };

    for (const category of categories) {
      const label = LABELS[category];
      if (!configured[category]) {
        const envVar = category === 'vulnerabilities' ? PERSISTED_CYPHER.vulnerabilities.envVar : PERSISTED_CYPHER.builds.envVar;
        result.coverage.push({
          category,
          state: 'not_configured',
          itemCount: 0,
          sources: ['teamwork-graph'],
          fetchedAt,
          message: `Teamwork Graph has no curated query for ${label}. Register the persisted query (npm run twg:register) and set ${envVar} to enable this check.`,
        });
        continue;
      }
      const mine = outcomes.filter((o) => o.category === category);
      const ran = mine.filter((o) => !o.skipped);
      const skipped = mine.length - ran.length;
      const failures = ran.filter((o) => o.error !== undefined);
      const truncated = ran.some((o) => o.truncated);
      const partialErrors = ran.reduce((sum, o) => sum + o.partialErrors, 0);
      let state: CategoryCoverage['state'];
      let message: string | undefined;
      if (selected.length === 0) {
        state = 'empty';
        message = 'No work items to check.';
      } else if (ran.length === 0) {
        state = 'unavailable';
        message = 'Not checked: the time limit for this request was reached before Teamwork Graph could be queried. Re-assess to try again.';
      } else if (failures.length === ran.length) {
        const described = describeError(failures[0]?.error);
        state = described.configuration ? 'not_configured' : 'error';
        message = described.message;
      } else if (failures.length > 0 || truncated || partialErrors > 0 || capped || skipped > 0) {
        state = 'partial';
        const parts: string[] = [];
        if (failures.length > 0) parts.push(`${plural(failures.length, 'lookup')} failed (${describeError(failures[0]?.error).message})`);
        if (capped) parts.push(`only the ${selected.length} highest-priority of ${eligible.length} work items were checked`);
        if (skipped > 0) parts.push(`the time limit for this request was reached after ${ran.length} of ${mine.length} work items were checked`);
        if (truncated) parts.push('some work items had more linked records than were fetched');
        if (partialErrors > 0) parts.push('Teamwork Graph returned partial results');
        message = `${parts.join('; ')}.`;
      } else if (counts[category] > 0) {
        state = 'complete';
      } else {
        state = 'empty';
        message = `No ${label} are linked to these work items in Teamwork Graph. If your tools are connected, also check that an admin has not disabled the app's graph scopes (missing scopes return empty results).`;
      }
      result.coverage.push({
        category,
        state,
        itemCount: counts[category],
        sources: ['teamwork-graph'],
        fetchedAt,
        message,
        latestSignalAt: undefined,
      });
    }
    if (capped) result.warnings.push(`Development signals were fetched for ${selected.length} of ${eligible.length} work items.`);
    const skippedLookups = outcomes.filter((o) => o.skipped).length;
    if (skippedLookups > 0) {
      result.warnings.push(`${plural(skippedLookups, 'Teamwork Graph lookup')} did not run because the time limit for this request was reached.`);
    }
    return result;
  }
}

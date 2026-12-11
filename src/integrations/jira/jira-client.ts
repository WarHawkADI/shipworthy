import { route } from '@forge/api';
import type { ProductFetcher } from '../fetcher';
import { DEFAULT_RETRY, ensureOk, hasRequestBudget, readJson, requestWithRetry, type RetryOptions } from '../http';
import { IntegrationError } from '../http';

export interface JiraStatus {
  name?: string;
  statusCategory?: { key?: string; name?: string };
}

export interface JiraLinkedIssue {
  id?: string;
  key: string;
  fields?: {
    summary?: string;
    status?: JiraStatus;
    priority?: { name?: string };
    issuetype?: { name?: string };
  };
}

export interface JiraIssueLink {
  id?: string;
  type?: { name?: string; inward?: string; outward?: string };
  inwardIssue?: JiraLinkedIssue;
  outwardIssue?: JiraLinkedIssue;
}

export interface JiraVersion {
  id: string;
  name: string;
  description?: string;
  projectId?: number;
  releaseDate?: string;
  startDate?: string;
  released?: boolean;
  archived?: boolean;
  overdue?: boolean;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    status?: JiraStatus;
    priority?: { name?: string } | null;
    issuetype?: { name?: string };
    assignee?: { displayName?: string; accountId?: string } | null;
    components?: Array<{ id?: string; name: string }>;
    updated?: string;
    issuelinks?: JiraIssueLink[];
    fixVersions?: JiraVersion[];
    project?: { id: string; key: string; name?: string };
  };
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraComponent {
  id: string;
  name: string;
  description?: string;
  lead?: { accountId?: string; displayName?: string };
  leadAccountId?: string;
  ari?: string;
  metadata?: Record<string, string>;
}

interface PageBeanVersion {
  values?: JiraVersion[];
  isLast?: boolean;
  startAt?: number;
  maxResults?: number;
  total?: number;
}

interface SearchResponse {
  issues?: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export const ISSUE_FIELDS = [
  'summary',
  'status',
  'priority',
  'issuetype',
  'assignee',
  'components',
  'updated',
  'issuelinks',
  'fixVersions',
  'project',
];

const PAGE_SIZE = 100;

/** Thin, typed wrapper over the documented Jira Cloud REST v3 endpoints the app uses. */
export class JiraClient {
  constructor(
    private readonly fetcher: ProductFetcher,
    private readonly retry: RetryOptions = DEFAULT_RETRY,
  ) {}

  private async getJson<T>(path: ReturnType<typeof route>, what: string): Promise<T> {
    if (!hasRequestBudget(this.retry)) {
      throw new IntegrationError(`${what} was not started because the request time budget was exhausted.`, 'jira');
    }
    const res = await requestWithRetry(() => this.fetcher.requestJira(path, { headers: { Accept: 'application/json' } }), this.retry);
    await ensureOk(res, 'jira', what);
    return readJson<T>(res, 'jira');
  }

  async getProject(projectKey: string): Promise<JiraProject> {
    return this.getJson<JiraProject>(route`/rest/api/3/project/${projectKey}`, 'Reading the project');
  }

  async listVersions(projectKey: string, includeReleased: boolean, maxVersions = 200): Promise<JiraVersion[]> {
    const status = includeReleased ? 'unreleased,released' : 'unreleased';
    const versions: JiraVersion[] = [];
    let startAt = 0;
    for (;;) {
      const page = await this.getJson<PageBeanVersion>(
        route`/rest/api/3/project/${projectKey}/version?startAt=${startAt}&maxResults=${50}&orderBy=${'-sequence'}&status=${status}`,
        'Listing project versions',
      );
      const values = page.values ?? [];
      versions.push(...values);
      if (page.isLast !== false || values.length === 0 || versions.length >= maxVersions) break;
      startAt += values.length;
    }
    return versions.slice(0, maxVersions);
  }

  async getVersion(versionId: string): Promise<JiraVersion> {
    return this.getJson<JiraVersion>(route`/rest/api/3/version/${versionId}`, 'Reading the version');
  }

  /** Enhanced JQL search with token pagination. Stops at `maxIssues` and reports truncation. */
  async searchIssues(jql: string, maxIssues: number): Promise<{ issues: JiraIssue[]; truncated: boolean }> {
    const issues: JiraIssue[] = [];
    let nextPageToken: string | undefined;
    for (;;) {
      if (!hasRequestBudget(this.retry)) return { issues, truncated: true };
      const body = JSON.stringify({
        jql,
        fields: ISSUE_FIELDS,
        maxResults: Math.min(PAGE_SIZE, maxIssues - issues.length),
        ...(nextPageToken ? { nextPageToken } : {}),
      });
      const res = await requestWithRetry(
        () =>
          this.fetcher.requestJira(route`/rest/api/3/search/jql`, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body,
          }),
        this.retry,
      );
      await ensureOk(res, 'jira', 'Searching release issues');
      const page = await readJson<SearchResponse>(res, 'jira');
      issues.push(...(page.issues ?? []));
      nextPageToken = page.nextPageToken;
      const more = page.isLast === false && Boolean(nextPageToken);
      if (!more) return { issues, truncated: false };
      if (issues.length >= maxIssues) return { issues, truncated: true };
    }
  }

  async getIssue(issueKey: string): Promise<JiraIssue> {
    return this.getJson<JiraIssue>(
      route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS.join(',')}`,
      'Reading the issue',
    );
  }

  async listComponents(projectKey: string): Promise<JiraComponent[]> {
    return this.getJson<JiraComponent[]>(
      route`/rest/api/3/project/${projectKey}/components?componentSource=${'auto'}`,
      'Listing project components',
    );
  }

  async myPermissions(projectKey: string | undefined, permissions: string[]): Promise<Record<string, boolean>> {
    const path = projectKey
      ? route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permissions.join(',')}`
      : route`/rest/api/3/mypermissions?permissions=${permissions.join(',')}`;
    const body = await this.getJson<{ permissions?: Record<string, { havePermission?: boolean }> }>(path, 'Checking permissions');
    const result: Record<string, boolean> = {};
    for (const p of permissions) result[p] = body.permissions?.[p]?.havePermission === true;
    return result;
  }

  async myself(): Promise<{ accountId: string; displayName?: string }> {
    return this.getJson(route`/rest/api/3/myself`, 'Reading the current user');
  }
}

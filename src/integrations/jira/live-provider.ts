import type { Provenance } from '../../models/common';
import type {
  CategoryCoverage,
  ComponentEvidence,
  DependencyEvidence,
  DocumentEvidence,
  IssueEvidence,
  ReleaseContext,
} from '../../models/evidence';
import type { ReleaseSummary } from '../../models/release';
import { ISSUE_KEY_PATTERN } from '../../security/validation';
import { isConsentError } from '../../utils/safety';
import { sortStrings, uniq } from '../../utils/text';
import { toRunbookEvidence, type ConfluenceClient } from '../confluence/confluence-client';
import { IntegrationError } from '../http';
import type { DevSignals, TeamworkGraphCollector } from '../teamwork-graph/twg-collector';
import type { ContextProvider, IssueReleaseLookup, ListReleasesOptions } from '../types';
import type { JiraClient, JiraComponent, JiraIssue } from './jira-client';
import { extractDependencies, toIssueEvidence, toReleaseSummary } from './mappers';

export interface LiveProviderOptions {
  siteUrl?: string;
  runbookLabel: string;
  maxIssues: number;
  clock: () => Date;
}

const MAX_BLOCKER_LOOKUP = 50;
const MAX_DEPENDENCY_HOPS = 3;

function errorMessage(error: unknown): string {
  if (isConsentError(error)) return 'Access needs your consent. Open Release Gatekeeper in Jira and allow access, then retry.';
  if (error instanceof IntegrationError) return error.message;
  return error instanceof Error ? error.message : 'Unknown error';
}

/** Errors that mean the caller may not see this project, as opposed to transient failures. */
function isAccessError(error: unknown): boolean {
  return error instanceof IntegrationError && (error.isAuthorization || error.isNotFound);
}

/**
 * Discovers live engineering context for a Jira version. Every request runs as
 * the current user, so the assessment only includes what that user may see.
 */
export class LiveContextProvider implements ContextProvider {
  readonly mode = 'live' as const;

  constructor(
    private readonly jira: JiraClient,
    private readonly twg: TeamworkGraphCollector,
    private readonly confluence: ConfluenceClient,
    private readonly options: LiveProviderOptions,
  ) {}

  private provenance(detail: string, source: Provenance['source'] = 'jira'): Provenance {
    return { source, fetchedAt: this.options.clock().toISOString(), detail };
  }

  async listReleases(projectKey: string, options: ListReleasesOptions = {}): Promise<ReleaseSummary[]> {
    const project = await this.jira.getProject(projectKey);
    const versions = await this.jira.listVersions(project.key, options.includeReleased === true);
    return versions
      .filter((v) => !v.archived)
      .map((v) => toReleaseSummary(v, project.key, project.name, this.options.siteUrl));
  }

  async getRelease(projectKey: string, releaseId: string): Promise<ReleaseSummary | undefined> {
    try {
      const project = await this.jira.getProject(projectKey);
      const version = await this.jira.getVersion(releaseId);
      // Never assess a version that belongs to a different project than the caller asked about.
      if (version.projectId !== undefined && String(version.projectId) !== String(project.id)) return undefined;
      return toReleaseSummary(version, project.key, project.name, this.options.siteUrl);
    } catch (error) {
      if (error instanceof IntegrationError && error.isNotFound) return undefined;
      throw error;
    }
  }

  async collect(release: ReleaseSummary): Promise<ReleaseContext> {
    const now = this.options.clock();
    const fetchedAt = now.toISOString();
    const warnings: string[] = [];
    const coverage: CategoryCoverage[] = [];
    const issueProv = this.provenance(`Jira search: fixVersion = ${release.id}`);

    // 1. Issues and their dependency links (one paginated JQL search).
    let jiraIssues: JiraIssue[] = [];
    let issuesOk = false;
    try {
      const jql = `project = "${release.projectKey}" AND fixVersion = ${release.id} ORDER BY key ASC`;
      const result = await this.jira.searchIssues(jql, this.options.maxIssues);
      jiraIssues = result.issues;
      issuesOk = true;
      coverage.push({
        category: 'issues',
        state: result.truncated ? 'partial' : jiraIssues.length > 0 ? 'complete' : 'empty',
        itemCount: jiraIssues.length,
        sources: ['jira'],
        fetchedAt,
        message: result.truncated
          ? `Only the first ${jiraIssues.length} work items were analysed.`
          : jiraIssues.length === 0
            ? 'No work items have this fix version.'
            : undefined,
      });
    } catch (error) {
      if (isAccessError(error) || isConsentError(error)) throw error;
      coverage.push({ category: 'issues', state: 'error', itemCount: 0, sources: ['jira'], fetchedAt, message: `Could not search Jira: ${errorMessage(error)}` });
      warnings.push('Jira issue search failed; the assessment is incomplete.');
    }
    const issues: IssueEvidence[] = jiraIssues.map((i) => toIssueEvidence(i, issueProv, this.options.siteUrl));

    // 2. Multi-hop blocking dependencies (up to 3 hops), enriched with blocker assignees where visible.
    let dependencies: DependencyEvidence[] = [];
    if (issuesOk) {
      const assignees = new Map<string, string | undefined>(issues.map((i) => [i.key, i.assigneeName]));
      const linkProv = this.provenance('Jira issue links (issuelinks field)');
      const transitiveProv = this.provenance('Jira issue links (multi-hop transitive traversal)');
      dependencies = jiraIssues.flatMap((i) => extractDependencies(i, linkProv, this.options.siteUrl, assignees));
      const seenKeys = new Set<string>(issues.map((i) => i.key));
      const seenEdges = new Set<string>(dependencies.map((d) => `${d.blockerKey}->${d.blockedKey}:${d.kind}`));

      let frontier = sortStrings(
        uniq(dependencies.filter((d) => d.blockerStatusCategory !== 'done' && !seenKeys.has(d.blockerKey)).map((d) => d.blockerKey)),
      ).filter((k) => ISSUE_KEY_PATTERN.test(k));

      for (let hop = 1; hop < MAX_DEPENDENCY_HOPS && frontier.length > 0; hop++) {
        const batch = frontier.slice(0, MAX_BLOCKER_LOOKUP);
        batch.forEach((k) => seenKeys.add(k));
        try {
          const lookup = await this.jira.searchIssues(`key in (${batch.join(',')})`, MAX_BLOCKER_LOOKUP);
          const nextFrontier: string[] = [];
          for (const b of lookup.issues) {
            assignees.set(b.key, b.fields.assignee?.displayName ?? undefined);
            const upstream = extractDependencies(b, transitiveProv, this.options.siteUrl, assignees);
            for (const dep of upstream) {
              const edgeId = `${dep.blockerKey}->${dep.blockedKey}:${dep.kind}`;
              if (!seenEdges.has(edgeId)) {
                seenEdges.add(edgeId);
                dependencies.push(dep);
              }
              if (dep.blockerStatusCategory !== 'done' && !seenKeys.has(dep.blockerKey) && ISSUE_KEY_PATTERN.test(dep.blockerKey)) {
                nextFrontier.push(dep.blockerKey);
              }
            }
          }
          frontier = sortStrings(uniq(nextFrontier));
          if (lookup.truncated) break;
        } catch (error) {
          warnings.push(`Could not read assignees or upstream links of blocking issues: ${errorMessage(error)}`);
          break;
        }
      }
      dependencies = dependencies.map((d) => ({ ...d, blockerAssigneeName: d.blockerAssigneeName ?? assignees.get(d.blockerKey) }));
      coverage.push({
        category: 'dependencies',
        state: dependencies.length > 0 ? 'complete' : 'empty',
        itemCount: dependencies.length,
        sources: ['jira'],
        fetchedAt,
        message: dependencies.length === 0 ? 'No blocking or dependency links were found on the release work items.' : undefined,
      });
    } else {
      coverage.push({ category: 'dependencies', state: 'error', itemCount: 0, sources: ['jira'], fetchedAt, message: 'Issue links could not be read because the issue search failed.' });
    }

    // 3-4. Components and runbooks, and Teamwork Graph development signals, in parallel.
    const [componentResult, devSignals] = await Promise.all([
      this.collectComponentsAndDocs(release, issues, issuesOk, fetchedAt),
      issuesOk
        ? this.twg.collect(issues)
        : Promise.resolve<DevSignals>({
            pullRequests: [],
            deployments: [],
            vulnerabilities: [],
            builds: [],
            coverage: (['pullRequests', 'deployments', 'vulnerabilities', 'builds'] as const).map((category) => ({
              category,
              state: 'error' as const,
              itemCount: 0,
              sources: ['teamwork-graph' as const],
              fetchedAt,
              message: 'Skipped because the release work items could not be loaded.',
            })),
            warnings: [],
          }),
    ]);
    coverage.push(...componentResult.coverage, ...devSignals.coverage);
    warnings.push(...componentResult.warnings, ...devSignals.warnings);

    return {
      release,
      mode: 'live',
      collectedAt: fetchedAt,
      issues,
      dependencies,
      pullRequests: devSignals.pullRequests,
      builds: devSignals.builds,
      deployments: devSignals.deployments,
      vulnerabilities: devSignals.vulnerabilities,
      components: componentResult.components,
      documents: componentResult.documents,
      coverage,
      warnings,
    };
  }

  private async collectComponentsAndDocs(
    release: ReleaseSummary,
    issues: IssueEvidence[],
    issuesOk: boolean,
    fetchedAt: string,
  ): Promise<{ components: ComponentEvidence[]; documents: DocumentEvidence[]; coverage: CategoryCoverage[]; warnings: string[] }> {
    const warnings: string[] = [];
    const coverage: CategoryCoverage[] = [];
    const names = sortStrings(uniq(issues.flatMap((i) => i.components)));
    const components: ComponentEvidence[] = [];

    if (!issuesOk) {
      coverage.push({ category: 'components', state: 'error', itemCount: 0, sources: ['jira'], fetchedAt, message: 'Skipped because the release work items could not be loaded.' });
    } else if (names.length === 0) {
      coverage.push({
        category: 'components',
        state: 'empty',
        itemCount: 0,
        sources: ['jira'],
        fetchedAt,
        message: 'None of the release work items has a component, so ownership and service health cannot be assessed.',
      });
    } else {
      let projectComponents: JiraComponent[] = [];
      let listed = true;
      try {
        projectComponents = await this.jira.listComponents(release.projectKey);
      } catch (error) {
        listed = false;
        warnings.push(`Could not read project components: ${errorMessage(error)}`);
      }
      const byName = new Map(projectComponents.map((c) => [c.name.toLowerCase(), c]));
      const prov: Provenance = { source: 'jira', fetchedAt, detail: 'Jira project components (componentSource=auto)' };
      for (const name of names) {
        const c = byName.get(name.toLowerCase());
        const compassBacked = Boolean(c?.ari?.startsWith('ari:cloud:compass'));
        const ownerName = c?.lead?.displayName;
        const ownerId = c?.lead?.accountId ?? c?.leadAccountId;
        components.push({
          id: c?.id ?? `jira-component-${name}`,
          name,
          ownerName,
          ownerId,
          // Compass-backed components are owned by teams that this API does not expose.
          ownerUnknown: !listed || (compassBacked && !ownerName && !ownerId),
          health: 'unknown',
          healthDetail: 'Service health is not available from Jira components.',
          issueKeys: issues.filter((i) => i.components.includes(name)).map((i) => i.key),
          provenance: prov,
        });
      }
      coverage.push({
        category: 'components',
        state: 'partial',
        itemCount: components.length,
        sources: ['jira'],
        fetchedAt,
        message: listed
          ? 'Ownership comes from Jira project components. Service health (Compass scorecards) is not available to this app, so health is reported as unknown.'
          : 'Component names were found on work items, but component details could not be read.',
      });
    }

    let documents: DocumentEvidence[] = [];
    try {
      const { pages, truncated } = await this.confluence.searchRunbooks(this.options.runbookLabel);
      const prov: Provenance = { source: 'confluence', fetchedAt, detail: `Confluence CQL: label = "${this.options.runbookLabel}"` };
      documents = toRunbookEvidence(pages, names, [release.projectKey, release.projectName ?? '', release.name], prov);
      coverage.push({
        category: 'documentation',
        state: truncated ? 'partial' : documents.length > 0 ? 'complete' : 'empty',
        itemCount: documents.length,
        sources: ['confluence'],
        fetchedAt,
        message: truncated
          ? 'More runbooks exist than were searched; results may be incomplete.'
          : documents.length === 0
            ? `No Confluence page labelled "${this.options.runbookLabel}" mentions this release's components.`
            : undefined,
        latestSignalAt: documents.map((d) => d.lastUpdated).filter((v): v is string => Boolean(v)).sort().pop(),
      });
    } catch (error) {
      const auth = isConsentError(error) || (error instanceof IntegrationError && (error.isAuthorization || error.isNotFound));
      coverage.push({
        category: 'documentation',
        state: auth ? 'not_configured' : 'error',
        itemCount: 0,
        sources: ['confluence'],
        fetchedAt,
        message: auth
          ? 'Confluence is not connected for Release Gatekeeper on this site, or you cannot search it. Connect the app to Confluence to check runbooks.'
          : `Confluence search failed: ${errorMessage(error)}`,
      });
    }
    return { components, documents, coverage, warnings };
  }

  async findIssueReleases(issueKey: string): Promise<IssueReleaseLookup | undefined> {
    let issue: JiraIssue;
    try {
      issue = await this.jira.getIssue(issueKey);
    } catch (error) {
      if (error instanceof IntegrationError && error.isNotFound) return undefined;
      throw error;
    }
    const project = issue.fields.project;
    if (!project) return undefined;
    const versions = issue.fields.fixVersions ?? [];
    const ordered = [...versions.filter((v) => !v.released && !v.archived), ...versions.filter((v) => v.released && !v.archived)];
    return {
      issue: toIssueEvidence(issue, this.provenance('Jira issue'), this.options.siteUrl),
      projectKey: project.key,
      releases: ordered.map((v) => toReleaseSummary(v, project.key, project.name, this.options.siteUrl)),
    };
  }
}

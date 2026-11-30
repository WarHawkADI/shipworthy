import type { DataSourceMode } from '../models/common';
import type { IssueEvidence, ReleaseContext } from '../models/evidence';
import type { ReleaseSummary } from '../models/release';

export interface ListReleasesOptions {
  includeReleased?: boolean;
}

export interface IssueReleaseLookup {
  issue: IssueEvidence;
  /** Fix versions of the issue that this provider can assess. */
  releases: ReleaseSummary[];
  projectKey: string;
}

/**
 * Context discovery contract shared by the demo and live data sources. The
 * engine only ever sees `ReleaseContext`, so every interface (Jira UI, Rovo,
 * MCP) is scored by the same code regardless of where evidence came from.
 */
export interface ContextProvider {
  readonly mode: DataSourceMode;
  listReleases(projectKey: string, options?: ListReleasesOptions): Promise<ReleaseSummary[]>;
  /** Returns undefined when the release does not exist in the project or is not visible to the caller. */
  getRelease(projectKey: string, releaseId: string): Promise<ReleaseSummary | undefined>;
  collect(release: ReleaseSummary): Promise<ReleaseContext>;
  findIssueReleases(issueKey: string): Promise<IssueReleaseLookup | undefined>;
}

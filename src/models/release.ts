import type { DataSourceMode } from './common';

/** A Jira version (fix version) that can be assessed. */
export interface ReleaseSummary {
  id: string;
  name: string;
  description?: string;
  projectKey: string;
  projectName?: string;
  releaseDate?: string;
  startDate?: string;
  released: boolean;
  archived: boolean;
  overdue?: boolean;
  mode: DataSourceMode;
  url?: string;
}

/** Unambiguous identifier for a release in a given data source. */
export interface ReleaseRef {
  mode: DataSourceMode;
  projectKey: string;
  releaseId: string;
}

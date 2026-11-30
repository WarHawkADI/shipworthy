import type { AssessmentSummary, ReleaseAssessment } from '../models/assessment';
import type { DataSourceMode } from '../models/common';
import { buildKey, listAll, type KeyValueStore } from './kv';

/**
 * Live assessments are cached per viewer because Jira and Teamwork Graph
 * results are permission-filtered: one user's cached evidence must never be
 * served to another user. Demo assessments are synthetic and shared.
 */
export interface AssessmentScope {
  mode: DataSourceMode;
  viewerId?: string;
}

export interface ReleaseSummaryIndexEntry {
  releaseId: string;
  releaseName: string;
  summary: AssessmentSummary;
}

const LIVE_CACHE_TTL_SECONDS = 30 * 24 * 3600;
const HISTORY_LIMIT = 20;

function scopeSegment(scope: AssessmentScope): string {
  if (scope.mode === 'demo') return 'shared';
  if (!scope.viewerId) throw new Error('Live assessments require a viewer identity');
  return `u.${scope.viewerId}`;
}

function pad(ms: number): string {
  return String(ms).padStart(15, '0');
}

export class AssessmentRepository {
  constructor(private readonly store: KeyValueStore) {}

  private latestKey(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return buildKey('assessment', scope.mode, scopeSegment(scope), projectKey, releaseId);
  }

  private summaryPrefix(scope: AssessmentScope, projectKey: string): string {
    return `${buildKey('summary', scope.mode, scopeSegment(scope), projectKey)}:`;
  }

  private historyPrefix(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return `${buildKey('history', scope.mode, scopeSegment(scope), projectKey, releaseId)}:`;
  }

  async getLatest(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<ReleaseAssessment | undefined> {
    return this.store.get<ReleaseAssessment>(this.latestKey(scope, projectKey, releaseId));
  }

  async save(scope: AssessmentScope, assessment: ReleaseAssessment, summary: AssessmentSummary): Promise<void> {
    const ttl = scope.mode === 'live' ? { ttlSeconds: LIVE_CACHE_TTL_SECONDS } : undefined;
    const { projectKey, id: releaseId, name } = assessment.release;
    await this.store.set(this.latestKey(scope, projectKey, releaseId), assessment, ttl);
    const entry: ReleaseSummaryIndexEntry = { releaseId, releaseName: name, summary };
    await this.store.set(`${this.summaryPrefix(scope, projectKey)}${releaseId}`, entry, ttl);
    const historyPrefix = this.historyPrefix(scope, projectKey, releaseId);
    // The digest keeps two assessments made in the same millisecond from overwriting each other.
    await this.store.set(`${historyPrefix}${pad(new Date(assessment.assessedAt).getTime())}-${assessment.inputDigest.slice(0, 8)}`, summary, ttl);
    const history = await listAll<AssessmentSummary>(this.store, historyPrefix, 200);
    const excess = history.length - HISTORY_LIMIT;
    if (excess > 0) {
      for (const item of history.slice(0, excess)) await this.store.delete(item.key);
    }
  }

  async listSummaries(scope: AssessmentScope, projectKey: string): Promise<Map<string, ReleaseSummaryIndexEntry>> {
    const items = await listAll<ReleaseSummaryIndexEntry>(this.store, this.summaryPrefix(scope, projectKey), 300);
    return new Map(items.map((i) => [i.value.releaseId, i.value]));
  }

  /** Oldest first. */
  async listHistory(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<AssessmentSummary[]> {
    const items = await listAll<AssessmentSummary>(this.store, this.historyPrefix(scope, projectKey, releaseId), 100);
    return items.map((i) => i.value);
  }

  async clearScope(scope: AssessmentScope): Promise<number> {
    let removed = 0;
    for (const kind of ['assessment', 'summary', 'history']) {
      const prefix = `${buildKey(kind, scope.mode, scopeSegment(scope))}:`;
      for (const item of await listAll(this.store, prefix, 1000)) {
        await this.store.delete(item.key);
        removed += 1;
      }
    }
    return removed;
  }
}

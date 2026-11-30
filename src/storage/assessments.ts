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
/** Forge KVS limits a single value to 240 KiB; stay well below it. */
const MAX_STORED_BYTES = 200_000;

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * Keep the stored assessment under the storage value limit by trimming the
 * evidence lists shown in the UI. Findings, scores and recommendations are
 * never trimmed, so the verdict and its explanation stay complete.
 */
export function fitForStorage(assessment: ReleaseAssessment, maxBytes = MAX_STORED_BYTES): ReleaseAssessment {
  if (byteLength(assessment) <= maxBytes) return assessment;
  const limits = [60, 25, 10, 0];
  for (const limit of limits) {
    const e = assessment.entities;
    const trimmed: ReleaseAssessment = {
      ...assessment,
      entities: {
        issues: e.issues.slice(0, limit),
        dependencies: e.dependencies.slice(0, limit),
        pullRequests: e.pullRequests.slice(0, limit),
        builds: e.builds.slice(0, limit),
        deployments: e.deployments.slice(0, limit),
        vulnerabilities: e.vulnerabilities.slice(0, limit),
        components: e.components.slice(0, limit),
        documents: e.documents.slice(0, limit),
      },
      warnings: [
        ...assessment.warnings,
        limit > 0
          ? `Evidence lists were shortened to ${limit} items per category to fit storage limits; scoring used all evidence.`
          : 'Evidence lists were omitted from the stored assessment to fit storage limits; scoring used all evidence.',
      ],
    };
    if (byteLength(trimmed) <= maxBytes) return trimmed;
  }
  throw new Error('The assessment is too large to store. Reduce MAX_RELEASE_ISSUES and retry.');
}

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

  async save(scope: AssessmentScope, assessment: ReleaseAssessment, summary: AssessmentSummary): Promise<ReleaseAssessment> {
    const ttl = scope.mode === 'live' ? { ttlSeconds: LIVE_CACHE_TTL_SECONDS } : undefined;
    const { projectKey, id: releaseId, name } = assessment.release;
    const stored = fitForStorage(assessment);
    await this.store.set(this.latestKey(scope, projectKey, releaseId), stored, ttl);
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
    return stored;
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

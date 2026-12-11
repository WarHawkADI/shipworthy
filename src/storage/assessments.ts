import { ASSESSMENT_SCHEMA_VERSION, type AssessmentDelta, type AssessmentSummary, type ReleaseAssessment } from '../models/assessment';
import type { DataSourceMode } from '../models/common';
import type { AffectedEntity, Finding } from '../models/finding';
import { AppError } from '../security/errors';
import { truncate } from '../utils/text';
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

export interface AssessmentStorageLimits {
  /** Largest value written. Forge KVS caps a single value at 240 KiB, so this stays well below it. */
  valueBytes: number;
  /** Most extra values the findings of one very large assessment may be split across. */
  maxFindingParts: number;
}

const DEFAULT_LIMITS: AssessmentStorageLimits = { valueBytes: 200_000, maxFindingParts: 12 };
const LIVE_CACHE_TTL_SECONDS = 30 * 24 * 3600;
const HISTORY_LIMIT = 20;
const COMPACT_TEXT_CHARS = 160;
/** Entities kept per compacted finding, in addition to components, documents and the release. */
const COMPACT_ENTITIES = 3;
const COMPACT_DELTA_ITEMS = 20;

/** A stored assessment whose findings may be kept in separate part values. */
interface StoredAssessment extends ReleaseAssessment {
  findingParts?: number;
  findingPartRecordId?: string;
  recordId?: string;
  assessmentSummary?: AssessmentSummary;
}

interface CommittedAssessment {
  key: string;
  head: StoredAssessment;
  assessment: ReleaseAssessment;
  summary?: AssessmentSummary;
}

interface AssessmentCursor {
  schemaVersion: typeof ASSESSMENT_SCHEMA_VERSION;
  recordId: string;
  assessmentId: string;
  evidenceCollectedAt: string;
  releaseId: string;
  releaseName: string;
  summary: AssessmentSummary;
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

interface StorageStep {
  /** Maximum items kept per evidence list. */
  entities: number;
  /** Findings from this position on (they are sorted by impact) keep only short details. */
  compactFindingsFrom?: number;
  recommendations?: number;
}

/** Progressively smaller stored forms, tried in order until the assessment fits. */
const STORAGE_STEPS: readonly StorageStep[] = [
  { entities: 60 },
  { entities: 25 },
  { entities: 10 },
  { entities: 10, compactFindingsFrom: 40, recommendations: 20 },
  { entities: 5, compactFindingsFrom: 40, recommendations: 10 },
];

const keepsEntity = (type: AffectedEntity['type']): boolean => type === 'component' || type === 'document' || type === 'release';

function compactFinding(f: Finding): Finding {
  return {
    ...f,
    discovered: truncate(f.discovered, COMPACT_TEXT_CHARS),
    whyItMatters: '',
    nextStep: truncate(f.nextStep, COMPACT_TEXT_CHARS),
    // Components, documents and the release always stay: per-component runbook checks and the blast radius use them.
    entities: f.entities.filter((e, i) => i < COMPACT_ENTITIES || keepsEntity(e.type)),
    sources: f.sources.slice(0, 1),
  };
}

function compactDelta(delta: AssessmentDelta | undefined): AssessmentDelta | undefined {
  if (!delta) return undefined;
  return {
    ...delta,
    resolved: delta.resolved.slice(0, COMPACT_DELTA_ITEMS),
    introduced: delta.introduced.slice(0, COMPACT_DELTA_ITEMS),
    changed: delta.changed.slice(0, COMPACT_DELTA_ITEMS),
    explanation: delta.explanation.slice(0, COMPACT_DELTA_ITEMS),
  };
}

function applyStep(assessment: ReleaseAssessment, step: StorageStep): ReleaseAssessment {
  const e = assessment.entities;
  const take = <T>(list: T[]): T[] => list.slice(0, step.entities);
  const from = step.compactFindingsFrom;
  const keepOwen = from !== undefined ? Math.min(10, step.entities * 2) : step.entities;
  const findingOwenEntries = Object.fromEntries(
    assessment.findings.slice(0, keepOwen).map((f) => [f.fingerprint, assessment.attribution.findingOwen[f.fingerprint] ?? 0]),
  );
  const compactAttribution = {
    ...assessment.attribution,
    findingOwen: findingOwenEntries,
    saturationDivergences: from !== undefined ? assessment.attribution.saturationDivergences.slice(0, 4) : assessment.attribution.saturationDivergences,
    issueAttribution: {
      ...assessment.attribution.issueAttribution,
      values: assessment.attribution.issueAttribution.values.slice(0, Math.min(12, step.entities * 2)),
    },
  };
  const compactGraph =
    from === undefined
      ? assessment.graph
      : {
          ...assessment.graph,
          cascadeRisk: {
            ...assessment.graph.cascadeRisk,
            topPaths: assessment.graph.cascadeRisk.topPaths.slice(0, 3),
            hazardShares: assessment.graph.cascadeRisk.hazardShares.slice(0, 3),
          },
          chokepoints: assessment.graph.chokepoints.slice(0, 4),
          coordinationFlags: assessment.graph.coordinationFlags.slice(0, 3),
        };
  const compactRecourse =
    from === undefined
      ? assessment.recourse
      : {
          ...assessment.recourse,
          toGoWithConditions: {
            ...assessment.recourse.toGoWithConditions,
            paretoPlans: assessment.recourse.toGoWithConditions.paretoPlans.slice(0, 1).map((p) => ({
              ...p,
              actionIds: p.actionIds.slice(0, 5),
              actionTitles: p.actionTitles.slice(0, 5),
              findingFingerprints: p.findingFingerprints.slice(0, 5),
            })),
          },
          toGo: {
            ...assessment.recourse.toGo,
            paretoPlans: assessment.recourse.toGo.paretoPlans.slice(0, 1).map((p) => ({
              ...p,
              actionIds: p.actionIds.slice(0, 5),
              actionTitles: p.actionTitles.slice(0, 5),
              findingFingerprints: p.findingFingerprints.slice(0, 5),
            })),
          },
          scopeTradeoffs: assessment.recourse.scopeTradeoffs.slice(0, 2),
        };
  return {
    ...assessment,
    attribution: compactAttribution,
    graph: compactGraph,
    recourse: compactRecourse,
    entities: {
      issues: take(e.issues),
      dependencies: take(e.dependencies),
      pullRequests: take(e.pullRequests),
      builds: take(e.builds),
      deployments: take(e.deployments),
      vulnerabilities: take(e.vulnerabilities),
      components: take(e.components),
      documents: take(e.documents),
    },
    findings: from === undefined ? assessment.findings : assessment.findings.map((f, i) => (i >= from ? compactFinding(f) : f)),
    recommendations: step.recommendations === undefined ? assessment.recommendations : assessment.recommendations.slice(0, step.recommendations),
    delta: from === undefined ? assessment.delta : compactDelta(assessment.delta),
    warnings: [
      ...assessment.warnings,
      `Evidence lists were shortened to ${step.entities} items per category to fit storage limits; scoring used all evidence.`,
      ...(from === undefined
        ? []
        : [
            'Details of lower-ranked findings and the remediation plan were shortened to fit storage limits; the score, verdict, findings and their contributions are unchanged.',
          ]),
    ],
  };
}

/**
 * Shrink an assessment for storage. Evidence lists are trimmed first; for very
 * large releases, details of findings below the top 40, the remediation plan and
 * the change log are shortened too. Every finding with its contribution and
 * related work items, the score and the verdict are always kept. When even the
 * smallest form exceeds one value, it is returned as is and the repository splits
 * its findings across several values.
 */
export function fitForStorage(assessment: ReleaseAssessment, maxBytes = DEFAULT_LIMITS.valueBytes): ReleaseAssessment {
  if (byteLength(assessment) <= maxBytes) return assessment;
  let candidate = assessment;
  for (const step of STORAGE_STEPS) {
    candidate = applyStep(assessment, step);
    if (byteLength(candidate) <= maxBytes) return candidate;
  }
  return candidate;
}

/** Split findings, in order, into groups that each serialise to at most `maxBytes` (a single oversized finding gets its own group). */
export function splitFindings(findings: Finding[], maxBytes: number): Finding[][] {
  const parts: Finding[][] = [];
  let current: Finding[] = [];
  let size = 2;
  for (const finding of findings) {
    const bytes = byteLength(finding) + 1;
    if (current.length > 0 && size + bytes > maxBytes) {
      parts.push(current);
      current = [];
      size = 2;
    }
    current.push(finding);
    size += bytes;
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

function tooLarge(assessment: ReleaseAssessment): AppError {
  return new AppError(
    'TOO_LARGE',
    `${assessment.release.name} is too large to store: its ${assessment.stats.issueCount} work items produced ${assessment.findings.length} findings.`,
    'Split the release into smaller fix versions and assess each one.',
  );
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
  constructor(
    private readonly store: KeyValueStore,
    private readonly limits: AssessmentStorageLimits = DEFAULT_LIMITS,
  ) {}

  private latestKey(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return buildKey('assessment', scope.mode, scopeSegment(scope), projectKey, releaseId);
  }

  private headPrefix(scope: AssessmentScope, projectKey: string, releaseId?: string): string {
    const base = releaseId
      ? this.latestKey(scope, projectKey, releaseId)
      : buildKey('assessment', scope.mode, scopeSegment(scope), projectKey);
    return `${base}:`;
  }

  private headKey(scope: AssessmentScope, projectKey: string, releaseId: string, recordId: string): string {
    return `${this.headPrefix(scope, projectKey, releaseId)}${recordId}`;
  }

  private currentKey(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return buildKey('assessment-current', scope.mode, scopeSegment(scope), projectKey, releaseId);
  }

  private currentPrefix(scope: AssessmentScope, projectKey: string): string {
    return `${buildKey('assessment-current', scope.mode, scopeSegment(scope), projectKey)}:`;
  }

  /** Parts are addressed by one unique record attempt, so retries cannot delete an earlier commit's parts. */
  private partKey(scope: AssessmentScope, projectKey: string, releaseId: string, recordId: string, index: number): string {
    return buildKey('assessment-part', scope.mode, scopeSegment(scope), projectKey, releaseId, recordId, String(index));
  }

  private summaryPrefix(scope: AssessmentScope, projectKey: string): string {
    return `${buildKey('summary', scope.mode, scopeSegment(scope), projectKey)}:`;
  }

  private historyPrefix(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return `${buildKey('history', scope.mode, scopeSegment(scope), projectKey, releaseId)}:`;
  }

  private async restore(
    scope: AssessmentScope,
    projectKey: string,
    releaseId: string,
    head: StoredAssessment,
  ): Promise<ReleaseAssessment | undefined> {
    if (head.schemaVersion !== ASSESSMENT_SCHEMA_VERSION) return undefined;
    const { assessmentSummary: _summary, findingPartRecordId: _record, recordId: _headRecord, findingParts, ...base } = head;
    const partRecordId = head.findingPartRecordId ?? head.recordId ?? head.assessmentId;
    if (!findingParts) return base;
    const parts = await Promise.all(
      Array.from({ length: findingParts }, (_, index) =>
        this.store.get<Finding[]>(this.partKey(scope, projectKey, releaseId, partRecordId, index)),
      ),
    );
    if (parts.some((part) => !part)) return undefined;
    return { ...base, findings: parts.flatMap((part) => part ?? []) };
  }

  private newer(a: StoredAssessment, b: StoredAssessment): number {
    return (
      b.freshness.evidenceCollectedAt.localeCompare(a.freshness.evidenceCollectedAt) ||
      b.assessedAt.localeCompare(a.assessedAt) ||
      b.assessmentId.localeCompare(a.assessmentId)
    );
  }

  private async latestCommitted(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<CommittedAssessment | undefined> {
    const items = await listAll<StoredAssessment>(this.store, this.headPrefix(scope, projectKey, releaseId), 100);
    const sorted = [...items].sort((a, b) => this.newer(a.value, b.value));
    const cursor = await this.store.get<AssessmentCursor>(this.currentKey(scope, projectKey, releaseId));
    if (cursor && cursor.schemaVersion === ASSESSMENT_SCHEMA_VERSION && sorted[0]) {
      const pointed = sorted.find((item) => item.value.recordId === cursor.recordId);
      if (
        pointed &&
        pointed.value.freshness.evidenceCollectedAt === sorted[0].value.freshness.evidenceCollectedAt &&
        pointed.value.assessedAt === sorted[0].value.assessedAt
      ) {
        const assessment = await this.restore(scope, projectKey, releaseId, pointed.value);
        if (assessment) return { key: pointed.key, head: pointed.value, assessment, summary: pointed.value.assessmentSummary };
      }
    }
    for (const item of sorted) {
      const assessment = await this.restore(scope, projectKey, releaseId, item.value);
      if (assessment) return { key: item.key, head: item.value, assessment, summary: item.value.assessmentSummary };
    }
    return undefined;
  }

  async getLatest(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<ReleaseAssessment | undefined> {
    return (await this.latestCommitted(scope, projectKey, releaseId))?.assessment;
  }

  async save(scope: AssessmentScope, assessment: ReleaseAssessment, summary: AssessmentSummary): Promise<ReleaseAssessment> {
    const ttl = scope.mode === 'live' ? { ttlSeconds: LIVE_CACHE_TTL_SECONDS } : undefined;
    const { projectKey, id: releaseId } = assessment.release;
    const recordId = globalThis.crypto.randomUUID();
    const recordKey = this.headKey(scope, projectKey, releaseId, recordId);
    const limit = this.limits.valueBytes;
    const stored = fitForStorage(assessment, limit);
    const writtenPartKeys: string[] = [];
    try {
      const completeHead: StoredAssessment = { ...stored, recordId, assessmentSummary: summary };
      if (byteLength(completeHead) <= limit) {
        await this.store.set(recordKey, completeHead, ttl);
      } else {
        const parts = splitFindings(stored.findings, limit);
        const head: StoredAssessment = {
          ...stored,
          findings: [],
          recordId,
          findingPartRecordId: recordId,
          findingParts: parts.length,
          assessmentSummary: summary,
        };
        if (parts.length > this.limits.maxFindingParts || byteLength(head) > limit || parts.some((part) => byteLength(part) > limit)) {
          throw tooLarge(assessment);
        }
        // All referenced parts exist before the unique head is published.
        for (const [index, part] of parts.entries()) {
          const key = this.partKey(scope, projectKey, releaseId, recordId, index);
          await this.store.set(key, part, ttl);
          writtenPartKeys.push(key);
        }
        await this.store.set(recordKey, head, ttl);
      }
    } catch (error) {
      for (const key of writtenPartKeys) {
        try {
          await this.store.delete(key);
        } catch (cleanupError) {
          console.error('[release-gatekeeper] could not clean up an uncommitted assessment part', cleanupError);
        }
      }
      throw error;
    }

    try {
      const cursor: AssessmentCursor = {
        schemaVersion: ASSESSMENT_SCHEMA_VERSION,
        recordId,
        assessmentId: stored.assessmentId,
        evidenceCollectedAt: stored.freshness.evidenceCollectedAt,
        releaseId,
        releaseName: stored.release.name,
        summary,
      };
      await this.store.set(this.currentKey(scope, projectKey, releaseId), cursor, ttl);
    } catch (cursorError) {
      try {
        await this.store.delete(recordKey);
        for (const key of writtenPartKeys) await this.store.delete(key);
      } catch (cleanupError) {
        console.error('[release-gatekeeper] could not remove an assessment whose cursor failed', cleanupError);
      }
      throw cursorError;
    }

    let committed = (await this.latestCommitted(scope, projectKey, releaseId)) ?? {
      key: recordKey,
      head: { ...stored, recordId, assessmentSummary: summary },
      assessment: stored,
      summary,
    };
    if (committed.assessment.assessmentId !== stored.assessmentId && committed.summary) {
      try {
        await this.store.set(
          this.currentKey(scope, projectKey, releaseId),
          {
            schemaVersion: ASSESSMENT_SCHEMA_VERSION,
            recordId: committed.head.recordId ?? committed.key,
            assessmentId: committed.assessment.assessmentId,
            evidenceCollectedAt: committed.assessment.freshness.evidenceCollectedAt,
            releaseId,
            releaseName: committed.assessment.release.name,
            summary: committed.summary,
          } satisfies AssessmentCursor,
          ttl,
        );
      } catch (cursorError) {
        console.error('[release-gatekeeper] could not restore the authoritative recency cursor', cursorError);
      }
    }

    try {
      const heads = await listAll<StoredAssessment>(this.store, this.headPrefix(scope, projectKey, releaseId), 100);
      committed = (await this.latestCommitted(scope, projectKey, releaseId)) ?? committed;
      const obsolete = [...heads]
        .sort((a, b) => this.newer(a.value, b.value))
        .filter(
          (item) =>
            item.key !== committed.key &&
            (item.value.freshness.evidenceCollectedAt < committed.assessment.freshness.evidenceCollectedAt ||
              item.value.assessmentId === committed.assessment.assessmentId),
        );
      for (const item of obsolete) {
        // Delete the head first; a reader can never see a head whose parts have just been removed.
        await this.store.delete(item.key);
        for (let index = 0; index < (item.value.findingParts ?? 0); index++) {
          await this.store.delete(
            this.partKey(
              scope,
              projectKey,
              releaseId,
              item.value.findingPartRecordId ?? item.value.recordId ?? item.value.assessmentId,
              index,
            ),
          );
        }
      }
    } catch (cleanupError) {
      console.error('[release-gatekeeper] could not prune superseded assessment heads', cleanupError);
    }

    committed = (await this.latestCommitted(scope, projectKey, releaseId)) ?? committed;
    try {
      const committedSummary = committed.summary ?? (committed.assessment.assessmentId === assessment.assessmentId ? summary : undefined);
      if (!committedSummary) return committed.assessment;
      const entry: ReleaseSummaryIndexEntry = {
        releaseId,
        releaseName: committed.assessment.release.name,
        summary: committedSummary,
      };
      await this.store.set(`${this.summaryPrefix(scope, projectKey)}${releaseId}`, entry, ttl);
      const historyPrefix = this.historyPrefix(scope, projectKey, releaseId);
      // The digest keeps two assessments made in the same millisecond from overwriting each other.
      await this.store.set(
        `${historyPrefix}${pad(new Date(committed.assessment.assessedAt).getTime())}-${committed.assessment.inputDigest.slice(0, 8)}`,
        committedSummary,
        ttl,
      );
      const history = await listAll<AssessmentSummary>(this.store, historyPrefix, 200);
      const excess = history.length - HISTORY_LIMIT;
      if (excess > 0) {
        for (const item of history.slice(0, excess)) await this.store.delete(item.key);
      }
    } catch (indexError) {
      // The head is already committed and authoritative. Indexes are rebuildable from future saves.
      console.error('[release-gatekeeper] assessment committed but its summary index update failed', indexError);
    }
    return committed.assessment;
  }

  async listSummaries(scope: AssessmentScope, projectKey: string): Promise<Map<string, ReleaseSummaryIndexEntry>> {
    const items = await listAll<ReleaseSummaryIndexEntry>(this.store, this.summaryPrefix(scope, projectKey), 300);
    const summaries = new Map(items.map((i) => [i.value.releaseId, i.value]));
    const cursors = await listAll<AssessmentCursor>(this.store, this.currentPrefix(scope, projectKey), 300);
    const cursorByRelease = new Map<string, AssessmentCursor>();
    for (const { value } of cursors) {
      if (value.schemaVersion === ASSESSMENT_SCHEMA_VERSION) {
        cursorByRelease.set(value.releaseId, value);
      }
    }
    const heads = await listAll<StoredAssessment>(this.store, this.headPrefix(scope, projectKey), 1000);
    const headsByRelease = new Map<string, StoredAssessment[]>();
    for (const { value } of heads) {
      if (value.schemaVersion !== ASSESSMENT_SCHEMA_VERSION || !value.assessmentSummary) continue;
      const list = headsByRelease.get(value.release.id) ?? [];
      list.push(value);
      headsByRelease.set(value.release.id, list);
    }
    for (const [releaseId, candidates] of headsByRelease) {
      const sorted = candidates.sort((a, b) => this.newer(a, b));
      const cursor = cursorByRelease.get(releaseId);
      const pointed = cursor ? sorted.find((head) => head.recordId === cursor.recordId) : undefined;
      const head =
        pointed &&
        pointed.freshness.evidenceCollectedAt === sorted[0]?.freshness.evidenceCollectedAt &&
        pointed.assessedAt === sorted[0]?.assessedAt
          ? pointed
          : sorted[0];
      if (!head?.assessmentSummary) continue;
      summaries.set(releaseId, {
        releaseId,
        releaseName: head.release.name,
        summary: head.assessmentSummary,
      });
    }
    for (const [releaseId, cursor] of cursorByRelease) {
      if (!headsByRelease.has(releaseId)) {
        summaries.set(releaseId, {
          releaseId,
          releaseName: cursor.releaseName,
          summary: cursor.summary,
        });
      }
    }
    return summaries;
  }

  /** Oldest first. */
  async listHistory(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<AssessmentSummary[]> {
    const items = await listAll<AssessmentSummary>(this.store, this.historyPrefix(scope, projectKey, releaseId), 100);
    return items.map((i) => i.value);
  }

  async clearScope(scope: AssessmentScope): Promise<number> {
    let removed = 0;
    for (const kind of ['assessment', 'assessment-current', 'assessment-part', 'summary', 'history']) {
      const prefix = `${buildKey(kind, scope.mode, scopeSegment(scope))}:`;
      for (const item of await listAll(this.store, prefix, 1000)) {
        await this.store.delete(item.key);
        removed += 1;
      }
    }
    return removed;
  }
}

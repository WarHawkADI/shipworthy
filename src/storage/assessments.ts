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
  return {
    ...assessment,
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

  /** Parts are addressed by assessment ID, so a head record is never combined with another assessment's parts. */
  private partKey(scope: AssessmentScope, projectKey: string, releaseId: string, assessmentId: string, index: number): string {
    return buildKey('assessment-part', scope.mode, scopeSegment(scope), projectKey, releaseId, assessmentId, String(index));
  }

  private summaryPrefix(scope: AssessmentScope, projectKey: string): string {
    return `${buildKey('summary', scope.mode, scopeSegment(scope), projectKey)}:`;
  }

  private historyPrefix(scope: AssessmentScope, projectKey: string, releaseId: string): string {
    return `${buildKey('history', scope.mode, scopeSegment(scope), projectKey, releaseId)}:`;
  }

  async getLatest(scope: AssessmentScope, projectKey: string, releaseId: string): Promise<ReleaseAssessment | undefined> {
    const head = await this.store.get<StoredAssessment>(this.latestKey(scope, projectKey, releaseId));
    // Records written by an earlier version of the app lack newer fields; collect fresh evidence instead.
    if (!head || head.schemaVersion !== ASSESSMENT_SCHEMA_VERSION) return undefined;
    if (!head.findingParts) return head;
    const parts = await Promise.all(
      Array.from({ length: head.findingParts }, (_, index) =>
        this.store.get<Finding[]>(this.partKey(scope, projectKey, releaseId, head.assessmentId, index)),
      ),
    );
    // A part is missing only when a concurrent save replaced this assessment; treat it as not cached.
    if (parts.some((part) => !part)) return undefined;
    const { findingParts: _findingParts, ...assessment } = head;
    return { ...assessment, findings: parts.flatMap((part) => part ?? []) };
  }

  async save(scope: AssessmentScope, assessment: ReleaseAssessment, summary: AssessmentSummary): Promise<ReleaseAssessment> {
    const ttl = scope.mode === 'live' ? { ttlSeconds: LIVE_CACHE_TTL_SECONDS } : undefined;
    const { projectKey, id: releaseId, name } = assessment.release;
    const latestKey = this.latestKey(scope, projectKey, releaseId);
    const limit = this.limits.valueBytes;
    const stored = fitForStorage(assessment, limit);
    const previous = await this.store.get<StoredAssessment>(latestKey);
    if (byteLength(stored) <= limit) {
      await this.store.set(latestKey, stored, ttl);
    } else {
      const parts = splitFindings(stored.findings, limit);
      const head: StoredAssessment = { ...stored, findings: [], findingParts: parts.length };
      if (parts.length > this.limits.maxFindingParts || byteLength(head) > limit || parts.some((part) => byteLength(part) > limit)) {
        throw tooLarge(assessment);
      }
      // Parts are written before the head that references them, so readers never see a partial assessment.
      for (const [index, part] of parts.entries()) {
        await this.store.set(this.partKey(scope, projectKey, releaseId, stored.assessmentId, index), part, ttl);
      }
      await this.store.set(latestKey, head, ttl);
    }
    if (previous?.findingParts && previous.assessmentId !== stored.assessmentId) {
      for (let index = 0; index < previous.findingParts; index++) {
        await this.store.delete(this.partKey(scope, projectKey, releaseId, previous.assessmentId, index));
      }
    }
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
    for (const kind of ['assessment', 'assessment-part', 'summary', 'history']) {
      const prefix = `${buildKey(kind, scope.mode, scopeSegment(scope))}:`;
      for (const item of await listAll(this.store, prefix, 1000)) {
        await this.store.delete(item.key);
        removed += 1;
      }
    }
    return removed;
  }
}

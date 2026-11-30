import type { StatusCategory } from '../models/common';
import type {
  BuildEvidence,
  CategoryCoverage,
  ComponentEvidence,
  ComponentHealth,
  CoverageState,
  DependencyEvidence,
  DeploymentEvidence,
  DocumentEvidence,
  EvidenceCategory,
  IssueEvidence,
  PullRequestEvidence,
  ReleaseContext,
  VulnerabilityEvidence,
  VulnerabilitySeverity,
  VulnerabilityStatus,
} from '../models/evidence';
import { EVIDENCE_CATEGORIES } from '../models/evidence';
import { parseDate } from '../utils/time';
import { sortStrings, truncate, uniq } from '../utils/text';

const MAX_TEXT = 255;

function byString<T>(get: (item: T) => string) {
  return (a: T, b: T): number => {
    const x = get(a);
    const y = get(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
}

function newer(a?: string, b?: string): boolean {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da) return false;
  if (!db) return true;
  return da > db;
}

export function normalizeIssueKey(key: string): string {
  return key.trim().toUpperCase();
}

export function normalizeStatusCategory(value: string | undefined | null): StatusCategory {
  const v = (value ?? '').toLowerCase().trim();
  if (v === 'done' || v === 'complete' || v === 'completed' || v === 'resolved' || v === 'closed') return 'done';
  if (v === 'indeterminate' || v === 'in progress' || v === 'in_progress' || v === 'inprogress') return 'indeterminate';
  if (v === 'new' || v === 'to do' || v === 'todo' || v === 'open' || v === 'undefined') return 'new';
  return 'unknown';
}

export function normalizeVulnerabilitySeverity(value: string | undefined | null): VulnerabilitySeverity {
  const v = (value ?? '').toLowerCase().trim();
  if (v === 'critical') return 'critical';
  if (v === 'high') return 'high';
  if (v === 'medium' || v === 'moderate') return 'medium';
  if (v === 'low' || v === 'info' || v === 'informational') return 'low';
  return 'unknown';
}

export function normalizeVulnerabilityStatus(value: string | undefined | null): VulnerabilityStatus {
  const v = (value ?? '').toLowerCase().trim();
  if (v === 'open' || v === 'opened' || v === 'active' || v === 'new' || v === 'reopened') return 'OPEN';
  if (v === 'closed' || v === 'resolved' || v === 'fixed' || v === 'remediated') return 'CLOSED';
  if (v === 'ignored' || v === 'dismissed' || v === 'accepted' || v === 'false_positive' || v === 'accepted_risk' || v === 'risk_accepted' || v === 'wont_fix') return 'IGNORED';
  return 'UNKNOWN';
}

const HEALTH_RANK: Record<ComponentHealth, number> = { unhealthy: 0, degraded: 1, unknown: 2, healthy: 3 };
const VULN_SEVERITY_RANK: Record<VulnerabilitySeverity, number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };

/** Combine coverage reports from several sources for the same category. */
export function mergeCoverage(entries: CategoryCoverage[]): CategoryCoverage {
  const first = entries[0];
  if (!first) throw new Error('mergeCoverage requires at least one entry');
  if (entries.length === 1) return first;
  const isSuccess = (s: CoverageState): boolean => s === 'complete' || s === 'empty' || s === 'partial';
  const succeeded = entries.filter((e) => isSuccess(e.state));
  const failed = entries.filter((e) => !isSuccess(e.state));
  const has = (list: CategoryCoverage[], s: CoverageState): boolean => list.some((e) => e.state === s);
  let state: CoverageState;
  if (succeeded.length > 0 && failed.length > 0) state = 'partial';
  else if (failed.length === 0) state = has(succeeded, 'partial') ? 'partial' : has(succeeded, 'complete') ? 'complete' : 'empty';
  else state = has(failed, 'error') ? 'error' : has(failed, 'unavailable') ? 'unavailable' : 'not_configured';
  const fetched = entries.map((e) => e.fetchedAt).filter((v): v is string => Boolean(v)).sort();
  return {
    category: first.category,
    state,
    itemCount: entries.reduce((sum, e) => sum + e.itemCount, 0),
    sources: sortStrings(uniq(entries.flatMap((e) => e.sources))) as CategoryCoverage['sources'],
    fetchedAt: fetched[fetched.length - 1],
    message:
      entries
        .map((e) => e.message)
        .filter((m): m is string => Boolean(m))
        .join(' ') || undefined,
    latestSignalAt: entries
      .map((e) => e.latestSignalAt)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop(),
  };
}

function dedupeIssues(issues: IssueEvidence[]): IssueEvidence[] {
  const map = new Map<string, IssueEvidence>();
  for (const raw of issues) {
    const issue: IssueEvidence = {
      ...raw,
      key: normalizeIssueKey(raw.key),
      summary: truncate(raw.summary ?? '', MAX_TEXT),
      components: sortStrings(uniq(raw.components ?? [])),
    };
    const existing = map.get(issue.key);
    if (!existing || newer(issue.updated, existing.updated)) map.set(issue.key, issue);
  }
  return [...map.values()].sort(byString((i) => i.key));
}

function dedupeDependencies(deps: DependencyEvidence[]): DependencyEvidence[] {
  const map = new Map<string, DependencyEvidence>();
  for (const raw of deps) {
    const dep: DependencyEvidence = {
      ...raw,
      blockerKey: normalizeIssueKey(raw.blockerKey),
      blockedKey: normalizeIssueKey(raw.blockedKey),
      blockerSummary: truncate(raw.blockerSummary ?? '', MAX_TEXT),
    };
    if (dep.blockerKey === dep.blockedKey) continue;
    map.set(`${dep.kind}|${dep.blockerKey}|${dep.blockedKey}`, dep);
  }
  return [...map.values()].sort(byString((d) => `${d.blockerKey}|${d.blockedKey}|${d.kind}`));
}

function mergeById<T extends { id: string; issueKeys: string[]; lastUpdated?: string }>(
  items: T[],
  keyOf: (item: T) => string,
): T[] {
  const map = new Map<string, T>();
  for (const raw of items) {
    const item = { ...raw, issueKeys: sortStrings(uniq(raw.issueKeys.map(normalizeIssueKey))) };
    const key = keyOf(item);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      continue;
    }
    const keep = newer(item.lastUpdated, existing.lastUpdated) ? item : existing;
    map.set(key, { ...keep, issueKeys: sortStrings(uniq([...existing.issueKeys, ...item.issueKeys])) });
  }
  return [...map.values()].sort(byString(keyOf));
}

function dedupeVulnerabilities(vulns: VulnerabilityEvidence[]): VulnerabilityEvidence[] {
  const map = new Map<string, VulnerabilityEvidence>();
  for (const raw of vulns) {
    const v: VulnerabilityEvidence = {
      ...raw,
      title: truncate(raw.title ?? '', MAX_TEXT),
      issueKeys: sortStrings(uniq(raw.issueKeys.map(normalizeIssueKey))),
      componentNames: sortStrings(uniq(raw.componentNames)),
    };
    const existing = map.get(v.id);
    if (!existing) {
      map.set(v.id, v);
      continue;
    }
    map.set(v.id, {
      ...existing,
      severity: VULN_SEVERITY_RANK[v.severity] < VULN_SEVERITY_RANK[existing.severity] ? v.severity : existing.severity,
      status: existing.status === 'OPEN' || v.status === 'OPEN' ? 'OPEN' : existing.status,
      issueKeys: sortStrings(uniq([...existing.issueKeys, ...v.issueKeys])),
      componentNames: sortStrings(uniq([...existing.componentNames, ...v.componentNames])),
    });
  }
  return [...map.values()].sort(byString((v) => v.id));
}

function dedupeComponents(components: ComponentEvidence[]): ComponentEvidence[] {
  const map = new Map<string, ComponentEvidence>();
  for (const raw of components) {
    const c: ComponentEvidence = { ...raw, issueKeys: sortStrings(uniq(raw.issueKeys.map(normalizeIssueKey))) };
    const key = c.name.trim().toLowerCase();
    const existing = map.get(key);
    if (!existing) {
      map.set(key, c);
      continue;
    }
    const worse = HEALTH_RANK[c.health] < HEALTH_RANK[existing.health] ? c : existing;
    map.set(key, {
      ...existing,
      health: worse.health,
      healthDetail: worse.healthDetail ?? existing.healthDetail,
      healthScore: worse.healthScore ?? existing.healthScore,
      ownerName: existing.ownerName ?? c.ownerName,
      ownerId: existing.ownerId ?? c.ownerId,
      url: existing.url ?? c.url,
      issueKeys: sortStrings(uniq([...existing.issueKeys, ...c.issueKeys])),
    });
  }
  return [...map.values()].sort(byString((c) => c.name.toLowerCase()));
}

function dedupeDocuments(docs: DocumentEvidence[]): DocumentEvidence[] {
  const map = new Map<string, DocumentEvidence>();
  for (const raw of docs) {
    const d: DocumentEvidence = {
      ...raw,
      title: truncate(raw.title ?? '', MAX_TEXT),
      componentNames: sortStrings(uniq(raw.componentNames)),
    };
    const existing = map.get(d.id);
    map.set(
      d.id,
      existing ? { ...existing, componentNames: sortStrings(uniq([...existing.componentNames, ...d.componentNames])) } : d,
    );
  }
  return [...map.values()].sort(byString((d) => d.id));
}

function normalizeCoverage(coverage: CategoryCoverage[]): CategoryCoverage[] {
  const grouped = new Map<EvidenceCategory, CategoryCoverage[]>();
  for (const entry of coverage) {
    const list = grouped.get(entry.category) ?? [];
    list.push(entry);
    grouped.set(entry.category, list);
  }
  return EVIDENCE_CATEGORIES.map((category) => {
    const entries = grouped.get(category);
    if (!entries || entries.length === 0) {
      return {
        category,
        state: 'unavailable' as const,
        itemCount: 0,
        sources: [],
        message: 'This evidence category was not collected.',
      };
    }
    return mergeCoverage(entries);
  });
}

/**
 * Produce a canonical, de-duplicated and deterministically ordered context.
 * Duplicate entities from multiple sources are merged rather than counted twice.
 */
export function normalizeContext(context: ReleaseContext): ReleaseContext {
  return {
    ...context,
    issues: dedupeIssues(context.issues),
    dependencies: dedupeDependencies(context.dependencies),
    pullRequests: mergeById<PullRequestEvidence>(
      context.pullRequests.map((p) => ({ ...p, title: truncate(p.title ?? '', MAX_TEXT) })),
      (p) => `${(p.repository ?? '').toLowerCase()}#${p.id}`,
    ),
    builds: mergeById<BuildEvidence>(context.builds, (b) => b.id),
    deployments: mergeById<DeploymentEvidence>(context.deployments, (d) => d.id),
    vulnerabilities: dedupeVulnerabilities(context.vulnerabilities),
    components: dedupeComponents(context.components),
    documents: dedupeDocuments(context.documents),
    coverage: normalizeCoverage(context.coverage),
    warnings: uniq(context.warnings),
  };
}

import type { Provenance } from '../../models/common';
import type { DependencyEvidence, DependencyKind, IssueEvidence } from '../../models/evidence';
import type { ReleaseSummary } from '../../models/release';
import { normalizeStatusCategory } from '../../core/normalize';
import type { JiraIssue, JiraIssueLink, JiraLinkedIssue, JiraVersion } from './jira-client';

export function siteBase(siteUrl?: string): string | undefined {
  if (!siteUrl) return undefined;
  return siteUrl.replace(/\/+$/, '');
}

export function toReleaseSummary(version: JiraVersion, projectKey: string, projectName: string | undefined, siteUrl?: string): ReleaseSummary {
  const base = siteBase(siteUrl);
  return {
    id: String(version.id),
    name: version.name,
    description: version.description || undefined,
    projectKey,
    projectName,
    releaseDate: version.releaseDate,
    startDate: version.startDate,
    released: version.released === true,
    archived: version.archived === true,
    overdue: version.overdue === true,
    mode: 'live',
    url: base ? `${base}/projects/${encodeURIComponent(projectKey)}/versions/${encodeURIComponent(String(version.id))}` : undefined,
  };
}

export function toIssueEvidence(issue: JiraIssue, provenance: Provenance, siteUrl?: string): IssueEvidence {
  const base = siteBase(siteUrl);
  const f = issue.fields ?? {};
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary ?? issue.key,
    status: f.status?.name ?? 'Unknown',
    statusCategory: normalizeStatusCategory(f.status?.statusCategory?.key),
    priority: f.priority?.name ?? undefined,
    issueType: f.issuetype?.name,
    assigneeName: f.assignee?.displayName ?? undefined,
    components: (f.components ?? []).map((c) => c.name).filter(Boolean),
    updated: f.updated,
    url: base ? `${base}/browse/${encodeURIComponent(issue.key)}` : undefined,
    provenance,
  };
}

/**
 * Interpret a Jira issue link from the perspective of `issue`.
 * Jira returns `inwardIssue` when the current issue is described by the link
 * type's *inward* text (e.g. "is blocked by"), and `outwardIssue` for the
 * outward text (e.g. "blocks").
 */
export function classifyLink(link: JiraIssueLink): { kind: DependencyKind; other: JiraLinkedIssue } | undefined {
  const name = link.type?.name?.toLowerCase() ?? '';
  const inward = link.type?.inward?.toLowerCase() ?? '';
  const outward = link.type?.outward?.toLowerCase() ?? '';
  if (link.inwardIssue && (inward.includes('blocked by') || (name.includes('block') && !outward.includes('blocked by')))) {
    return { kind: 'blocks', other: link.inwardIssue };
  }
  if (link.outwardIssue && outward.includes('blocked by')) {
    return { kind: 'blocks', other: link.outwardIssue };
  }
  if (link.outwardIssue && outward.includes('depends on')) {
    return { kind: 'depends-on', other: link.outwardIssue };
  }
  if (link.inwardIssue && inward.includes('depends on')) {
    return { kind: 'depends-on', other: link.inwardIssue };
  }
  return undefined;
}

export function extractDependencies(
  issue: JiraIssue,
  provenance: Provenance,
  siteUrl: string | undefined,
  assigneeByKey: Map<string, string | undefined>,
): DependencyEvidence[] {
  const base = siteBase(siteUrl);
  const deps: DependencyEvidence[] = [];
  for (const link of issue.fields?.issuelinks ?? []) {
    const classified = classifyLink(link);
    if (!classified) continue;
    const other = classified.other;
    deps.push({
      kind: classified.kind,
      blockerKey: other.key,
      blockerSummary: other.fields?.summary ?? other.key,
      blockerStatus: other.fields?.status?.name ?? 'Unknown',
      blockerStatusCategory: normalizeStatusCategory(other.fields?.status?.statusCategory?.key),
      blockerAssigneeName: assigneeByKey.get(other.key),
      blockerUrl: base ? `${base}/browse/${encodeURIComponent(other.key)}` : undefined,
      blockedKey: issue.key,
      linkType: link.type?.name ?? 'Link',
      provenance,
    });
  }
  return deps;
}

import type { ReleaseAssessment } from '../models/assessment';
import type { DocumentEvidence } from '../models/evidence';
import type { AffectedEntity } from '../models/finding';
import { attributeIssueRisk } from './issue-risk';
import { toAgentPayload, type AgentAssessmentPayload } from './report';
import { daysBetween, parseDate } from '../utils/time';
import { listOf, plural, round1 } from '../utils/text';
import type { DecisionRecord } from '../models/decision';

export interface BlastRadiusPayload extends AgentAssessmentPayload {
  blastRadius: {
    summary: string;
    impactedComponents: Array<{ name: string; health: string; owner?: string; changedBy: string[]; openRisks: number }>;
    blockingChains: Array<{ blocker: string; blockerSummary: string; blockerStatus: string; blocks: string[]; owner?: string; resolved: boolean }>;
    issuesByRisk: Array<{ key: string; summary?: string; status?: string; riskPoints: number; risks: string[] }>;
    unmergedPullRequests: Array<{ title: string; repository?: string; status: string; issues: string[]; url?: string }>;
    failedDeployments: Array<{ name: string; environment: string; state: string; url?: string }>;
    openVulnerabilities: Array<{ id: string; severity: string; title: string; components: string[] }>;
  };
}

/** Blast-radius view: what this release touches and how failures could propagate. */
export function toBlastRadiusPayload(assessment: ReleaseAssessment, decisions?: DecisionRecord[]): BlastRadiusPayload {
  const base = toAgentPayload(assessment, { decisions, maxFindings: 10 });
  const e = assessment.entities;
  const openFindings = assessment.findings.filter((f) => f.severity !== 'info');
  const componentRisk = (name: string): number =>
    openFindings.filter((f) => f.entities.some((x) => x.type === 'component' && x.key.toLowerCase() === name.toLowerCase())).length;

  const chains = new Map<string, BlastRadiusPayload['blastRadius']['blockingChains'][number]>();
  for (const d of e.dependencies) {
    const existing = chains.get(d.blockerKey);
    if (existing) {
      if (!existing.blocks.includes(d.blockedKey)) existing.blocks.push(d.blockedKey);
      continue;
    }
    chains.set(d.blockerKey, {
      blocker: d.blockerKey,
      blockerSummary: d.blockerSummary,
      blockerStatus: d.blockerStatus,
      blocks: [d.blockedKey],
      owner: d.blockerAssigneeName,
      resolved: d.blockerStatusCategory === 'done',
    });
  }

  const attribution = attributeIssueRisk(assessment);
  const issuesByRisk = [...attribution.entries()]
    .filter(([, points]) => points > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([key, points]) => {
      const issue = e.issues.find((i) => i.key === key);
      return {
        key,
        summary: issue?.summary,
        status: issue?.status,
        riskPoints: round1(points),
        risks: assessment.findings.filter((f) => f.relatedIssueKeys.includes(key)).map((f) => f.title),
      };
    });

  const latestFailures = assessment.findings.filter((f) => f.kind === 'failed_deployment');
  const impacted = e.components.map((c) => ({
    name: c.name,
    health: c.health,
    owner: c.ownerName,
    changedBy: c.issueKeys,
    openRisks: componentRisk(c.name),
  }));
  const openChains = [...chains.values()].filter((c) => !c.resolved);

  return {
    ...base,
    blastRadius: {
      summary:
        `${assessment.release.name} changes ${e.issues.length} work items across ${impacted.length} component${impacted.length === 1 ? '' : 's'}` +
        `${openChains.length ? `, with ${openChains.length} unresolved blocking dependenc${openChains.length === 1 ? 'y' : 'ies'}` : ''}.`,
      impactedComponents: impacted.sort((a, b) => b.openRisks - a.openRisks || a.name.localeCompare(b.name)),
      blockingChains: [...chains.values()].sort((a, b) => Number(a.resolved) - Number(b.resolved) || a.blocker.localeCompare(b.blocker)),
      issuesByRisk,
      unmergedPullRequests: e.pullRequests
        .filter((p) => p.status === 'OPEN' || p.status === 'DRAFT')
        .map((p) => ({ title: p.title, repository: p.repository, status: p.status, issues: p.issueKeys, url: p.url })),
      failedDeployments: latestFailures.map((f) => ({
        name: f.entities[0]?.label ?? f.title,
        environment: f.title.replace(/^(Failed|Rolled back) deployment to /, ''),
        state: f.entities[0]?.status ?? 'FAILED',
        url: f.entities[0]?.url,
      })),
      openVulnerabilities: e.vulnerabilities
        .filter((v) => v.status === 'OPEN' || v.status === 'UNKNOWN')
        .map((v) => ({ id: v.identifier ?? v.id, severity: v.severity, title: v.title, components: v.componentNames })),
    },
  };
}

/**
 * PASS: every runbook check in scope passed. ISSUES_FOUND: missing or stale runbooks.
 * UNVERIFIED: documentation could not be read. COMPONENT_NOT_IN_RELEASE: the requested
 * component is not part of the release, so nothing was checked for it.
 */
export type RunbookCheckStatus = 'PASS' | 'ISSUES_FOUND' | 'UNVERIFIED' | 'COMPONENT_NOT_IN_RELEASE';

export interface RunbookFreshnessPayload {
  source: 'Release Gatekeeper deterministic engine';
  dataSource: string;
  release: { id: string; name: string; projectKey: string };
  assessedAt: string;
  policy: { staleAfterDays: number };
  evidence: { state: string; sources: string[]; note?: string };
  status: RunbookCheckStatus;
  componentsInScope: string[];
  runbooks: Array<{ title: string; url?: string; lastUpdated?: string; ageDays?: number; status: 'fresh' | 'stale' | 'undated'; components: string[] }>;
  componentsWithoutRunbook: string[];
  /** True when the release has no components to match and no runbook was found for it. */
  releaseRunbookMissing: boolean;
  findings: Array<{ title: string; severity: string; points: number; nextStep: string }>;
  verdict: string;
  guidance: string;
}

export function toRunbookPayload(assessment: ReleaseAssessment, staleAfterDays: number, componentFilter?: string): RunbookFreshnessPayload {
  const now = parseDate(assessment.assessedAt) ?? new Date();
  const requested = componentFilter?.trim() || undefined;
  const filter = requested?.toLowerCase();
  const inScope = assessment.scopeComponentNames;
  const component = filter ? inScope.find((n) => n.toLowerCase() === filter) : undefined;
  const coversFilter = (entities: AffectedEntity[]): boolean => entities.some((x) => x.type === 'component' && x.key.toLowerCase() === filter);

  const docs: DocumentEvidence[] = assessment.entities.documents.filter(
    (d) => d.kind === 'runbook' && (!filter || d.componentNames.some((c) => c.toLowerCase() === filter)),
  );
  const coverage = assessment.coverage.categories.find((c) => c.category === 'documentation');
  // Findings are never trimmed for storage, so the verdict is based on them rather than on the document list.
  const runbookFindings = assessment.findings.filter(
    (f) => (f.kind === 'missing_runbook' || f.kind === 'stale_runbook') && (!filter || coversFilter(f.entities)),
  );
  const missing = runbookFindings
    .filter((f) => f.kind === 'missing_runbook')
    .flatMap((f) => f.entities.filter((x) => x.type === 'component').map((x) => x.key));
  const releaseRunbookMissing = runbookFindings.some((f) => f.kind === 'missing_runbook' && !f.entities.some((x) => x.type === 'component'));
  const staleCount = runbookFindings.filter((f) => f.kind === 'stale_runbook').length;

  const runbooks = docs.map((d) => {
    const updated = parseDate(d.lastUpdated);
    const ageDays = updated ? daysBetween(updated, now) : undefined;
    const status: 'fresh' | 'stale' | 'undated' = ageDays === undefined ? 'undated' : ageDays > staleAfterDays ? 'stale' : 'fresh';
    return { title: d.title, url: d.url, lastUpdated: d.lastUpdated, ageDays, status, components: d.componentNames };
  });

  const checked = coverage?.state === 'complete' || coverage?.state === 'empty';
  let status: RunbookCheckStatus;
  let verdict: string;
  if (requested && !component) {
    status = 'COMPONENT_NOT_IN_RELEASE';
    verdict = `${requested} is not a component of ${assessment.release.name}, so its runbook was not checked. ${
      inScope.length ? `Components in scope: ${inScope.join(', ')}.` : 'The work items in this release have no components.'
    }`;
  } else if (!checked) {
    status = 'UNVERIFIED';
    verdict = `Runbooks could not be verified (${coverage?.state ?? 'unavailable'}). ${coverage?.message ?? ''}`.trim();
  } else if (runbookFindings.length === 0) {
    status = 'PASS';
    verdict = component
      ? `${component} has a runbook updated within policy.`
      : inScope.length
        ? 'All components in scope have a runbook updated within policy.'
        : 'A runbook updated within policy was found for this release.';
  } else {
    status = 'ISSUES_FOUND';
    const problems = [
      ...(missing.length ? [`${plural(missing.length, 'component')} without a runbook`] : []),
      ...(releaseRunbookMissing ? ['no release runbook (the work items have no components)'] : []),
      ...(staleCount ? [plural(staleCount, 'stale runbook')] : []),
    ];
    verdict = `Runbook problems: ${listOf(problems)}.`;
  }

  return {
    source: 'Release Gatekeeper deterministic engine',
    dataSource: assessment.mode === 'demo' ? 'DEMO DATA (synthetic, clearly labelled; not from this site)' : 'Live data from this Atlassian site',
    release: { id: assessment.release.id, name: assessment.release.name, projectKey: assessment.release.projectKey },
    assessedAt: assessment.assessedAt,
    policy: { staleAfterDays },
    evidence: { state: coverage?.state ?? 'unavailable', sources: coverage?.sources ?? [], note: coverage?.message },
    status,
    componentsInScope: inScope,
    runbooks,
    componentsWithoutRunbook: missing,
    releaseRunbookMissing,
    findings: runbookFindings.map((f) => ({ title: f.title, severity: f.severity, points: round1(f.contribution), nextStep: f.nextStep })),
    verdict,
    guidance:
      'Relay these results as given. Only status PASS means the runbooks are fine. UNVERIFIED means runbook freshness is unknown, and COMPONENT_NOT_IN_RELEASE means nothing was checked for that component.',
  };
}

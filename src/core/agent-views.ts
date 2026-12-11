import type { ReleaseAssessment } from '../models/assessment';
import type { DocumentEvidence } from '../models/evidence';
import type { AffectedEntity } from '../models/finding';
import { attributeIssueRisk } from './issue-risk';
import { toAgentPayload, type AgentAssessmentPayload } from './report';
import { daysBetween, parseDate } from '../utils/time';
import { listOf, plural, round1 } from '../utils/text';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';

export interface BlastRadiusPayload extends AgentAssessmentPayload {
  blastRadius: {
    summary: string;
    impactedComponents: Array<{ name: string; health: string; owner?: string; changedBy: string[]; openRisks: number }>;
    blockingChains: Array<{ blocker: string; blockerSummary: string; blockerStatus: string; blocks: string[]; owner?: string; resolved: boolean }>;
    issuesByRisk: Array<{ key: string; summary?: string; status?: string; riskPoints: number; risks: string[] }>;
    unmergedPullRequests: Array<{ title: string; repository?: string; status: string; issues: string[]; url?: string }>;
    failedDeployments: Array<{ name: string; environment: string; state: string; url?: string }>;
    openVulnerabilities: Array<{ id: string; severity: string; title: string; components: string[] }>;
    /** Multi-hop graph metrics: Tarjan SCC cycles, leaky Noisy-OR bounds, chokepoints, bus factor & dispersion. */
    graphAnalytics: {
      maxDependencyDepth: number;
      propagationCost: number;
      cycles: Array<{ nodes: string[]; witnessCycle: string[] }>;
      cascadeInterval: [number, number];
      topPropagationPaths: Array<{ path: string[]; probability: number; explanation: string }>;
      chokepoints: Array<{ key: string; type: string; dominatedWorkItems: number; reason: string }>;
      dispersion: { componentCount: number; shannonEntropy: number; giniSimpson: number; label: string };
      busFactor: { value: number; atRisk: boolean; note: string };
      coordinationFlags: Array<{ blockerKey: string; blockedKey: string; reason: string }>;
    };
    /** Evidence lists shortened for storage. Open risks above come from findings and are complete. */
    trimmedEvidence?: string;
  };
}

/** Blast-radius view: what this release touches and how failures could propagate. */
export function toBlastRadiusPayload(assessment: ReleaseAssessment, policy: ScoringPolicy, decisions?: DecisionRecord[]): BlastRadiusPayload {
  const base = toAgentPayload(assessment, policy, { decisions, maxFindings: 10 });
  const e = assessment.entities;
  const findings = assessment.findings;
  const openFindings = findings.filter((f) => f.severity !== 'info');
  const componentRisk = (name: string): number =>
    openFindings.filter((f) => f.entities.some((x) => x.type === 'component' && x.key.toLowerCase() === name.toLowerCase())).length;

  // Findings are never trimmed for storage, so open chains, pull requests and vulnerabilities come from them.
  const chains = new Map<string, BlastRadiusPayload['blastRadius']['blockingChains'][number]>();
  for (const f of findings) {
    const blocker = f.entities[0];
    if ((f.kind !== 'open_blocker' && f.kind !== 'open_dependency') || !blocker) continue;
    chains.set(blocker.key, {
      blocker: blocker.key,
      blockerSummary: blocker.label,
      blockerStatus: blocker.status ?? 'Open',
      blocks: f.relatedIssueKeys.filter((k) => k !== blocker.key),
      owner: f.owner,
      resolved: false,
    });
  }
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
        risks: findings.filter((f) => f.relatedIssueKeys.includes(key)).map((f) => f.title),
      };
    });

  const latestFailures = findings.filter((f) => f.kind === 'failed_deployment');
  const impacted = assessment.scopeComponentNames.map((name) => {
    const c = e.components.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return { name, health: c?.health ?? 'unknown', owner: c?.ownerName, changedBy: c?.issueKeys ?? [], openRisks: componentRisk(name) };
  });
  const openChains = [...chains.values()].filter((c) => !c.resolved);
  const trimmed = (Object.keys(assessment.entityCounts) as Array<keyof ReleaseAssessment['entities']>).filter(
    (key) => e[key].length < assessment.entityCounts[key],
  );
  const issueCount = assessment.stats.issueCount;

  return {
    ...base,
    blastRadius: {
      summary:
        `${assessment.release.name} changes ${plural(issueCount, 'work item')} across ${plural(impacted.length, 'component')}` +
        `${openChains.length ? `, with ${plural(openChains.length, 'unresolved blocking dependency', 'unresolved blocking dependencies')}` : ''}.`,
      impactedComponents: impacted.sort((a, b) => b.openRisks - a.openRisks || a.name.localeCompare(b.name)),
      blockingChains: [...chains.values()].sort((a, b) => Number(a.resolved) - Number(b.resolved) || a.blocker.localeCompare(b.blocker)),
      issuesByRisk,
      unmergedPullRequests: findings
        .filter((f) => f.kind === 'open_pull_request')
        .map((f) => {
          const pr = f.entities[0];
          const listed = e.pullRequests.find((p) => p.id === pr?.key);
          return { title: pr?.label ?? f.title, repository: listed?.repository, status: pr?.status ?? 'OPEN', issues: f.relatedIssueKeys, url: pr?.url };
        }),
      failedDeployments: latestFailures.map((f) => ({
        name: f.entities[0]?.label ?? f.title,
        environment: f.title.replace(/^(Failed|Rolled back) deployment to /, ''),
        state: f.entities[0]?.status ?? 'FAILED',
        url: f.entities[0]?.url,
      })),
      openVulnerabilities: findings
        .filter((f) => f.kind === 'open_vulnerability')
        .map((f) => ({
          id: f.entities[0]?.key ?? f.fingerprint,
          severity: f.severity,
          title: f.entities[0]?.label ?? f.title,
          components: f.entities.filter((x) => x.type === 'component').map((x) => x.key),
        })),
      graphAnalytics: {
        maxDependencyDepth: assessment.graph.maxDependencyDepth,
        propagationCost: assessment.graph.propagationCost,
        cycles: assessment.graph.cycles,
        cascadeInterval: [assessment.graph.cascadeRisk.lowerBound, assessment.graph.cascadeRisk.upperBound],
        topPropagationPaths: assessment.graph.cascadeRisk.topPaths.map((p) => ({
          path: p.path,
          probability: p.probability,
          explanation: p.explanation,
        })),
        chokepoints: assessment.graph.chokepoints.map((c) => ({
          key: c.key,
          type: c.type,
          dominatedWorkItems: c.dominatedWorkItems,
          reason: c.reason,
        })),
        dispersion: assessment.graph.dispersion,
        busFactor: {
          value: assessment.graph.busFactor.value,
          atRisk: assessment.graph.busFactor.atRisk,
          note: assessment.graph.busFactor.note,
        },
        coordinationFlags: assessment.graph.coordinationFlags.map((c) => ({
          blockerKey: c.blockerKey,
          blockedKey: c.blockedKey,
          reason: c.reason,
        })),
      },
      trimmedEvidence: trimmed.length
        ? `Stored evidence lists were shortened (${trimmed.map((k) => `${k}: ${e[k].length} of ${assessment.entityCounts[k]}`).join(', ')}). Resolved dependencies and component details may be incomplete; open risks are complete.`
        : undefined,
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
  // Components come from the release's work items; when those were only partly read, the component scope is incomplete.
  const issuesCoverage = assessment.coverage.categories.find((c) => c.category === 'issues');
  const scopeComplete = issuesCoverage?.state === 'complete' || issuesCoverage?.state === 'empty';
  const scopeGap = `not all work items of ${assessment.release.name} could be read (${issuesCoverage?.state ?? 'unavailable'})`;
  let status: RunbookCheckStatus;
  let verdict: string;
  if (requested && !component && !scopeComplete) {
    status = 'UNVERIFIED';
    verdict = `${requested} was not found on the work items that were analysed, but ${scopeGap}, so its runbook could not be verified.`;
  } else if (requested && !component) {
    status = 'COMPONENT_NOT_IN_RELEASE';
    verdict = `${requested} is not a component of ${assessment.release.name}, so its runbook was not checked. ${
      inScope.length ? `Components in scope: ${inScope.join(', ')}.` : 'The work items in this release have no components.'
    }`;
  } else if (!checked) {
    status = 'UNVERIFIED';
    verdict = `Runbooks could not be verified (${coverage?.state ?? 'unavailable'}). ${coverage?.message ?? ''}`.trim();
  } else if (runbookFindings.length === 0 && !component && !scopeComplete) {
    status = 'UNVERIFIED';
    verdict = `Runbooks are current for the ${plural(inScope.length, 'component')} found, but ${scopeGap}, so other components may lack runbooks.`;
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
    verdict = `Runbook problems: ${listOf(problems)}.${scopeComplete || component ? '' : ` There may be more: ${scopeGap}.`}`;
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

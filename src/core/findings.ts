import type { Provenance, Severity } from '../models/common';
import type {
  CategoryCoverage,
  ComponentEvidence,
  CoverageState,
  DependencyEvidence,
  DocumentEvidence,
  EvidenceCategory,
  IssueEvidence,
  ReleaseContext,
} from '../models/evidence';
import { EVIDENCE_CATEGORIES } from '../models/evidence';
import type { AffectedEntity, Finding, FindingKind, RiskCategory } from '../models/finding';
import type { ScoringPolicy } from '../models/policy';
import { daysBetween, describeAge, minutesBetween, parseDate } from '../utils/time';
import { listOf, plural, sortStrings, truncate, uniq } from '../utils/text';
import { detectDependencyCycles } from './graph';
import { isWaivedEvidence, maxSeverity } from './policy';

/** A finding before scoring assigns points, contribution and gating. */
export type DraftFinding = Omit<Finding, 'points' | 'contribution' | 'gating'>;

export const EVIDENCE_LABELS: Record<EvidenceCategory, string> = {
  issues: 'work items',
  dependencies: 'issue dependencies',
  pullRequests: 'pull requests',
  builds: 'builds',
  deployments: 'deployments',
  vulnerabilities: 'vulnerabilities',
  components: 'components',
  documentation: 'runbooks and documentation',
};

const EVIDENCE_GAP_SEVERITY: Record<EvidenceCategory, Severity> = {
  issues: 'high',
  dependencies: 'high',
  vulnerabilities: 'high',
  pullRequests: 'medium',
  deployments: 'medium',
  builds: 'low',
  components: 'low',
  documentation: 'low',
};

/** Categories whose absence must be called out explicitly (absence != safety). */
const EXTERNAL_CATEGORIES: ReadonlySet<EvidenceCategory> = new Set([
  'pullRequests',
  'builds',
  'deployments',
  'vulnerabilities',
  'components',
]);

const CONNECT_GUIDANCE: Record<EvidenceCategory, string> = {
  issues: 'Check that the app can browse this project and that the version has work items assigned.',
  dependencies: 'Check that issue links are visible to you and that the app has permission to read them.',
  pullRequests:
    'Connect your source control tool (Bitbucket, GitHub or GitLab) to Jira and include issue keys in branch names, commits or pull request titles.',
  builds: 'Connect your CI tool to Jira so builds are associated with work items.',
  deployments: 'Connect your CI/CD tool to Jira deployments so deployments are associated with work items and environments.',
  vulnerabilities:
    'Connect a security tool to the Jira security feature so vulnerabilities are linked to work items and components.',
  components: 'Add components to the issues in this release so ownership and service health can be assessed.',
  documentation: 'Publish runbooks in Confluence with the label "runbook" and mention the component they cover.',
};

const DONE = 'done';

interface RuleContext {
  context: ReleaseContext;
  policy: ScoringPolicy;
  now: Date;
  releaseName: string;
  releaseIssueKeys: Set<string>;
  issueByKey: Map<string, IssueEvidence>;
  coverage: Map<EvidenceCategory, CategoryCoverage>;
}

function issueEntity(rc: RuleContext, key: string, fallback?: Partial<AffectedEntity>): AffectedEntity {
  const issue = rc.issueByKey.get(key);
  return {
    type: 'issue',
    key,
    label: issue?.summary ?? fallback?.label ?? key,
    url: issue?.url ?? fallback?.url,
    status: issue?.status ?? fallback?.status,
  };
}

function releaseEntity(rc: RuleContext): AffectedEntity {
  const r = rc.context.release;
  return { type: 'release', key: r.id, label: r.name, url: r.url, status: r.released ? 'Released' : 'Unreleased' };
}

function relatedToRelease(rc: RuleContext, keys: Iterable<string>): string[] {
  return sortStrings(uniq([...keys].filter((k) => rc.releaseIssueKeys.has(k))));
}

function issuesTouchingComponents(rc: RuleContext, componentNames: string[]): string[] {
  if (componentNames.length === 0) return [];
  const wanted = new Set(componentNames.map((n) => n.toLowerCase()));
  return rc.context.issues.filter((i) => i.components.some((c) => wanted.has(c.toLowerCase()))).map((i) => i.key);
}

function dedupeProvenance(list: Provenance[]): Provenance[] {
  const seen = new Map<string, Provenance>();
  for (const p of list) seen.set(`${p.source}|${p.detail ?? ''}`, p);
  return [...seen.values()];
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function ageText(rc: RuleContext, iso?: string): string {
  const d = parseDate(iso);
  return d ? ` ${describeAge(minutesBetween(d, rc.now))} ago` : '';
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function dependencyFindings(rc: RuleContext): DraftFinding[] {
  const open = rc.context.dependencies.filter((d) => d.blockerStatusCategory !== DONE);
  const byBlocker = new Map<string, DependencyEvidence[]>();
  const adj = new Map<string, string[]>();
  for (const dep of open) {
    const list = byBlocker.get(dep.blockerKey) ?? [];
    list.push(dep);
    byBlocker.set(dep.blockerKey, list);
    const out = adj.get(dep.blockerKey) ?? [];
    if (!out.includes(dep.blockedKey)) out.push(dep.blockedKey);
    adj.set(dep.blockerKey, out);
  }

  // Follow multi-hop edges so transitive upstream blockers attribute to the release items they reach.
  const downstreamReleaseKeys = (start: string): string[] => {
    const visited = new Set<string>([start]);
    const queue = [start];
    const reached: string[] = [];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head] as string;
      for (const next of adj.get(cur) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push(next);
        if (rc.releaseIssueKeys.has(next)) reached.push(next);
      }
    }
    return sortStrings(uniq(reached));
  };

  const findings: DraftFinding[] = [];
  for (const [blockerKey, deps] of [...byBlocker.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const first = deps[0];
    if (!first) continue;
    const isBlocks = deps.some((d) => d.kind === 'blocks');
    const directBlocked = sortStrings(uniq(deps.map((d) => d.blockedKey)));
    const directInRelease = directBlocked.filter((k) => rc.releaseIssueKeys.has(k));
    const transitiveInRelease = downstreamReleaseKeys(blockerKey);
    const targetReleaseKeys = directInRelease.length > 0 ? directInRelease : transitiveInRelease;
    const isTransitiveOnly = directInRelease.length === 0 && transitiveInRelease.length > 0;
    const displayTargets = isTransitiveOnly ? transitiveInRelease : directBlocked;

    const inRelease = rc.releaseIssueKeys.has(blockerKey);
    const kind: FindingKind = isBlocks ? 'open_blocker' : 'open_dependency';
    const verb = isBlocks ? (isTransitiveOnly ? 'transitively blocks' : 'blocks') : 'is a dependency of';
    const viaClause = isTransitiveOnly ? ` (via ${listOf(directBlocked)})` : '';
    findings.push({
      fingerprint: `${kind}:${blockerKey}`,
      kind,
      category: 'blocking_dependency',
      severity: isBlocks ? 'critical' : 'high',
      title: isBlocks
        ? `${blockerKey} ${isTransitiveOnly ? 'transitively blocks' : 'is blocking'} ${plural(displayTargets.length, 'issue')} in this release`
        : `${plural(displayTargets.length, 'issue')} depend on unfinished ${blockerKey}`,
      discovered: `${blockerKey} “${first.blockerSummary}” is ${first.blockerStatus} and ${verb} ${listOf(displayTargets)}${viaClause} in ${rc.releaseName}.${
        inRelease ? ' It is itself part of this release.' : ''
      }`,
      whyItMatters: isBlocks
        ? 'Work in this release cannot be finished or verified until its blocking dependency is resolved. Shipping now risks releasing incomplete or broken functionality.'
        : 'This release depends on unfinished work. If the dependency slips, the dependent changes may not behave as expected in production.',
      nextStep: `Resolve ${blockerKey}${first.blockerAssigneeName ? ` (assigned to ${first.blockerAssigneeName})` : ''}, or move ${listOf(
        targetReleaseKeys.length > 0 ? targetReleaseKeys : directBlocked,
      )} out of ${rc.releaseName} and re-plan.`,
      entities: [
        issueEntity(rc, blockerKey, { label: first.blockerSummary, url: first.blockerUrl, status: first.blockerStatus }),
        ...displayTargets.map((k) => issueEntity(rc, k)),
      ],
      relatedIssueKeys: relatedToRelease(rc, [...targetReleaseKeys, ...directBlocked, blockerKey]),
      sources: dedupeProvenance(deps.map((d) => d.provenance)),
      owner: first.blockerAssigneeName,
    });
  }

  // Tarjan SCC deadlock detection: emit a critical gating finding for any circular blocking cycle.
  for (const cycle of detectDependencyCycles(rc.context)) {
    const cycleId = cycle.nodes.join('+');
    const witness = cycle.witnessCycle.join(' → ');
    const related = relatedToRelease(
      rc,
      cycle.nodes.flatMap((n) => [n, ...downstreamReleaseKeys(n)]),
    );
    const cycleSources = dedupeProvenance(
      open.filter((d) => cycle.nodes.includes(d.blockerKey) && cycle.nodes.includes(d.blockedKey)).map((d) => d.provenance),
    );
    findings.push({
      fingerprint: `circular_dependency:${cycleId}`,
      kind: 'circular_dependency',
      category: 'blocking_dependency',
      severity: 'critical',
      title: `Circular blocking dependency: ${witness}`,
      discovered: `Tarjan SCC analysis detected a circular blocking deadlock involving ${listOf(cycle.nodes)} (${witness}).`,
      whyItMatters:
        'Circular dependencies cannot be satisfied in any linear execution order and indicate either a broken Jira link or an architectural deadlock.',
      nextStep: `Inspect the blocking links in ${witness}, remove the erroneous cycle edge or split one work item into an unblocked prerequisite.`,
      entities: cycle.nodes.map((k) => issueEntity(rc, k)),
      relatedIssueKeys: related,
      sources: cycleSources.length > 0 ? cycleSources : [{ source: 'jira', fetchedAt: rc.context.collectedAt }],
    });
  }

  return findings;
}

function blockerPriorityFindings(rc: RuleContext, coveredBlockers: Set<string>): DraftFinding[] {
  const priorities = new Set(rc.policy.blockerPriorities.map((p) => p.toLowerCase()));
  return rc.context.issues
    .filter(
      (i) =>
        i.statusCategory !== DONE &&
        i.priority !== undefined &&
        priorities.has(i.priority.toLowerCase()) &&
        !coveredBlockers.has(i.key),
    )
    .map((issue) => ({
      fingerprint: `blocker_priority_issue:${issue.key}`,
      kind: 'blocker_priority_issue' as const,
      category: 'blocking_dependency' as const,
      severity: 'high' as const,
      title: `${issue.key} is an unresolved ${issue.priority}-priority issue`,
      discovered: `${issue.key} “${issue.summary}” has ${issue.priority} priority and is still ${issue.status}.`,
      whyItMatters:
        'Issues prioritised as blockers signal known defects or must-have work. Releasing with them open usually means shipping a known problem.',
      nextStep: `Resolve ${issue.key}${issue.assigneeName ? ` (assigned to ${issue.assigneeName})` : ''} before release, or lower its priority with a documented rationale.`,
      entities: [issueEntity(rc, issue.key)],
      relatedIssueKeys: [issue.key],
      sources: [issue.provenance],
      owner: issue.assigneeName,
    }));
}

function vulnerabilityFindings(rc: RuleContext): DraftFinding[] {
  const open = rc.context.vulnerabilities.filter((v) => v.status === 'OPEN' || v.status === 'UNKNOWN');
  const groups = new Map<string, typeof open>();
  for (const v of open) {
    const key = (v.identifier ?? v.id).toLowerCase();
    const list = groups.get(key) ?? [];
    list.push(v);
    groups.set(key, list);
  }
  const findings: DraftFinding[] = [];
  for (const [key, list] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const first = list[0];
    if (!first) continue;
    let severity: Severity = 'low';
    for (const v of list) severity = maxSeverity(severity, v.severity === 'unknown' ? 'medium' : v.severity);
    const components = sortStrings(uniq(list.flatMap((v) => v.componentNames)));
    const issueKeys = sortStrings(uniq(list.flatMap((v) => v.issueKeys)));
    const label = first.identifier ?? first.id;
    const unconfirmed = list.every((v) => v.status === 'UNKNOWN');
    findings.push({
      fingerprint: `open_vulnerability:${key}`,
      kind: 'open_vulnerability',
      category: 'vulnerability',
      severity,
      title: `${capitalize(severity)} vulnerability ${label}${components.length ? ` in ${listOf(components, 2)}` : ''}`,
      discovered: `${label} “${first.title}” (${severity} severity) is ${unconfirmed ? 'not confirmed as fixed' : 'open'}${
        issueKeys.length ? ` and linked to ${listOf(issueKeys)}` : ''
      }${components.length ? ` in ${listOf(components)}` : ''}.`,
      whyItMatters:
        severity === 'critical' || severity === 'high'
          ? 'Shipping a known high-impact vulnerability exposes customers and can breach security policy or compliance obligations.'
          : 'Known vulnerabilities widen the attack surface and should be fixed on a defined timeline.',
      nextStep: `Patch or upgrade the affected dependency${components.length ? ` in ${listOf(components, 2)}` : ''}, re-run the security scan and confirm ${label} is closed before deploying.`,
      entities: [
        { type: 'vulnerability', key: label, label: first.title, url: first.url, status: first.status },
        ...components.map((c): AffectedEntity => ({ type: 'component', key: c, label: c })),
      ],
      relatedIssueKeys: relatedToRelease(rc, [...issueKeys, ...issuesTouchingComponents(rc, components)]),
      sources: dedupeProvenance(list.map((v) => v.provenance)),
    });
  }
  return findings;
}

function latestBy<T extends { lastUpdated?: string }>(items: T[]): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    if (!best) {
      best = item;
      continue;
    }
    const a = parseDate(item.lastUpdated)?.getTime() ?? -Infinity;
    const b = parseDate(best.lastUpdated)?.getTime() ?? -Infinity;
    if (a > b) best = item;
  }
  return best;
}

function deploymentFindings(rc: RuleContext): DraftFinding[] {
  const groups = new Map<string, typeof rc.context.deployments>();
  for (const d of rc.context.deployments) {
    const key = `${d.environment.toLowerCase()}|${(d.pipeline ?? d.name).toLowerCase()}`;
    const list = groups.get(key) ?? [];
    list.push(d);
    groups.set(key, list);
  }
  const findings: DraftFinding[] = [];
  for (const [key, list] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const latest = latestBy(list);
    if (!latest || (latest.state !== 'FAILED' && latest.state !== 'ROLLED_BACK')) continue;
    const severity: Severity =
      latest.environmentType === 'production'
        ? 'critical'
        : latest.environmentType === 'staging'
          ? 'high'
          : latest.environmentType === 'testing'
            ? 'medium'
            : 'low';
    const rolledBack = latest.state === 'ROLLED_BACK';
    const issueKeys = sortStrings(uniq(list.flatMap((d) => d.issueKeys)));
    findings.push({
      fingerprint: `failed_deployment:${key}`,
      kind: 'failed_deployment',
      category: 'failed_deployment',
      severity,
      title: `${rolledBack ? 'Rolled back' : 'Failed'} deployment to ${latest.environment}`,
      discovered: `The latest deployment “${latest.name}” to ${latest.environment} (${latest.environmentType}) ${
        rolledBack ? 'was rolled back' : 'failed'
      }${ageText(rc, latest.lastUpdated)}${issueKeys.length ? `. It includes ${listOf(issueKeys)}` : ''}.`,
      whyItMatters:
        latest.environmentType === 'production'
          ? 'A failing production pipeline means this release cannot be deployed safely and the recovery path is unproven.'
          : latest.environmentType === 'staging'
            ? 'Staging is the last gate before production; a failed deployment means the release candidate has not been validated.'
            : 'A failing pipeline in a lower environment signals integration problems that will surface later.',
      nextStep: `Investigate the ${latest.environment} deployment logs, fix the cause and redeploy successfully before promoting ${rc.releaseName}.`,
      entities: [{ type: 'deployment', key: latest.id, label: `${latest.name} → ${latest.environment}`, url: latest.url, status: latest.state }],
      relatedIssueKeys: relatedToRelease(rc, issueKeys),
      sources: dedupeProvenance(list.map((d) => d.provenance)),
    });
  }
  return findings;
}

function buildFindings(rc: RuleContext): DraftFinding[] {
  const groups = new Map<string, typeof rc.context.builds>();
  for (const b of rc.context.builds) {
    const key = (b.pipeline ?? b.name).toLowerCase();
    const list = groups.get(key) ?? [];
    list.push(b);
    groups.set(key, list);
  }
  const findings: DraftFinding[] = [];
  for (const [key, list] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const latest = latestBy(list);
    if (!latest || latest.state !== 'FAILED') continue;
    const issueKeys = sortStrings(uniq(list.flatMap((b) => b.issueKeys)));
    findings.push({
      fingerprint: `failed_build:${key}`,
      kind: 'failed_build',
      category: 'failed_deployment',
      severity: 'medium',
      title: `Failing build “${truncate(latest.name, 60)}”`,
      discovered: `The most recent run of build “${latest.name}” failed${ageText(rc, latest.lastUpdated)}${
        issueKeys.length ? `. It covers ${listOf(issueKeys)}` : ''
      }.`,
      whyItMatters: 'A failing build means the release candidate is not reproducible and automated tests may not have run.',
      nextStep: 'Fix the failing build and confirm a green pipeline for the release branch.',
      entities: [{ type: 'build', key: latest.id, label: latest.name, url: latest.url, status: latest.state }],
      relatedIssueKeys: relatedToRelease(rc, issueKeys),
      sources: dedupeProvenance(list.map((b) => b.provenance)),
    });
  }
  return findings;
}

function pullRequestFindings(rc: RuleContext): DraftFinding[] {
  return rc.context.pullRequests
    .filter((pr) => pr.status === 'OPEN' || pr.status === 'DRAFT')
    .map((pr) => {
      const repo = pr.repository ? ` in ${pr.repository}` : '';
      return {
        fingerprint: `open_pull_request:${(pr.repository ?? '').toLowerCase()}#${pr.id}`,
        kind: 'open_pull_request' as const,
        category: 'unmerged_pull_request' as const,
        severity: 'high' as const,
        title: `Unmerged pull request${repo}: ${truncate(pr.title, 70)}`,
        discovered: `Pull request “${pr.title}”${repo} is ${pr.status === 'DRAFT' ? 'still a draft' : 'open'}${
          pr.issueKeys.length ? ` and linked to ${listOf(pr.issueKeys)}` : ''
        }.`,
        whyItMatters: 'Code for this release has not been merged, so what ships may not match what was reviewed and tested.',
        nextStep: `Complete review and merge the pull request${pr.author ? ` (author: ${pr.author})` : ''}, or remove ${
          pr.issueKeys.length ? listOf(pr.issueKeys) : 'the linked work'
        } from ${rc.releaseName}.`,
        entities: [{ type: 'pull-request' as const, key: pr.id, label: pr.title, url: pr.url, status: pr.status }],
        relatedIssueKeys: relatedToRelease(rc, pr.issueKeys),
        sources: [pr.provenance],
        owner: pr.author,
      };
    });
}

function componentFindings(rc: RuleContext): DraftFinding[] {
  const findings: DraftFinding[] = [];
  const componentCoverage = rc.coverage.get('components');
  const ownershipKnown = componentCoverage?.state === 'complete' || componentCoverage?.state === 'partial';
  for (const c of rc.context.components) {
    const related = relatedToRelease(rc, [...c.issueKeys, ...issuesTouchingComponents(rc, [c.name])]);
    const entity: AffectedEntity = { type: 'component', key: c.name, label: c.name, url: c.url, status: c.health };
    if (c.health === 'unhealthy' || c.health === 'degraded') {
      const unhealthy = c.health === 'unhealthy';
      findings.push({
        fingerprint: `${unhealthy ? 'unhealthy_component' : 'degraded_component'}:${c.name.toLowerCase()}`,
        kind: unhealthy ? 'unhealthy_component' : 'degraded_component',
        category: 'component_health',
        severity: unhealthy ? 'high' : 'medium',
        title: `${c.name} is ${c.health}`,
        discovered: `Component ${c.name} reports ${c.health} health${c.healthDetail ? `: ${c.healthDetail}` : ''}${
          related.length ? `. It is changed by ${listOf(related)}` : ''
        }.`,
        whyItMatters:
          'Deploying changes into an unhealthy service compounds risk: failures become harder to diagnose and roll back, and customer impact grows.',
        nextStep: `Restore ${c.name} to a healthy state (resolve failing scorecard checks or open incidents) before deploying changes to it.`,
        entities: [entity],
        relatedIssueKeys: related,
        sources: [c.provenance],
        owner: c.ownerName,
      });
    }
    if (ownershipKnown && !c.ownerUnknown && !c.ownerName && !c.ownerId) {
      findings.push({
        fingerprint: `unowned_component:${c.name.toLowerCase()}`,
        kind: 'unowned_component',
        category: 'component_ownership',
        severity: 'medium',
        title: `${c.name} has no owner`,
        discovered: `Component ${c.name} has no owner team or component lead${related.length ? ` and is changed by ${listOf(related)}` : ''}.`,
        whyItMatters: 'Without a clear owner, incidents after release have no escalation path and reviews may be skipped.',
        nextStep: `Assign an owner team (Compass) or a component lead (Jira) to ${c.name}.`,
        entities: [entity],
        relatedIssueKeys: related,
        sources: [c.provenance],
      });
    }
  }
  return findings;
}

function documentationFindings(rc: RuleContext): DraftFinding[] {
  const coverage = rc.coverage.get('documentation');
  const state: CoverageState | undefined = coverage?.state;
  if (state !== 'complete' && state !== 'empty') return [];
  const runbooks = rc.context.documents.filter((d) => d.kind === 'runbook');
  const staleAfter = rc.policy.documentation.staleAfterDays;
  const componentNames = componentNamesInScope(rc.context.components, rc.context.issues);
  const findings: DraftFinding[] = [];
  const staleDocs = new Map<string, { doc: DocumentEvidence; components: string[] }>();
  const sources = coverage?.sources ?? [];
  const searchProvenance: Provenance[] = sources.map((s) => ({ source: s, fetchedAt: coverage?.fetchedAt ?? rc.context.collectedAt }));

  const checkFreshness = (covering: DocumentEvidence[], componentName?: string): void => {
    const newest = latestBy(covering.map((d) => ({ ...d, lastUpdated: d.lastUpdated })));
    if (!newest) return;
    const updated = parseDate(newest.lastUpdated);
    const age = updated ? daysBetween(updated, rc.now) : Number.POSITIVE_INFINITY;
    if (age <= staleAfter) return;
    const entry = staleDocs.get(newest.id) ?? { doc: newest, components: [] };
    if (componentName) entry.components.push(componentName);
    staleDocs.set(newest.id, entry);
  };

  if (componentNames.length > 0) {
    for (const name of componentNames) {
      const covering = runbooks.filter((r) => r.componentNames.some((n) => n.toLowerCase() === name.toLowerCase()));
      if (covering.length === 0) {
        const related = relatedToRelease(rc, issuesTouchingComponents(rc, [name]));
        findings.push({
          fingerprint: `missing_runbook:${name.toLowerCase()}`,
          kind: 'missing_runbook',
          category: 'missing_runbook',
          severity: 'medium',
          title: `No runbook for ${name}`,
          discovered: `No runbook covering ${name} was found in the connected documentation.`,
          whyItMatters:
            'If this release causes an incident, on-call engineers will lack documented deploy, rollback and recovery steps, increasing time to recover.',
          nextStep: `Create a runbook for ${name} covering deployment, rollback, monitoring and escalation. Label it “runbook” and mention the component name.`,
          entities: [{ type: 'component', key: name, label: name }],
          relatedIssueKeys: related,
          sources: searchProvenance,
        });
      } else {
        checkFreshness(covering, name);
      }
    }
  } else if (runbooks.length === 0 && (rc.coverage.get('issues')?.state === 'complete' || rc.coverage.get('issues')?.state === 'empty')) {
    // Only claim the work items have no components when all of them could be read.
    findings.push({
      fingerprint: `missing_runbook:release:${rc.context.release.id}`,
      kind: 'missing_runbook',
      category: 'missing_runbook',
      severity: 'low',
      title: 'No release runbook found',
      discovered: `No runbook was found for ${rc.releaseName}, and its issues have no components to match runbooks against.`,
      whyItMatters: 'Without a runbook, rollback and recovery steps are improvised during incidents.',
      nextStep: 'Create a release runbook with deployment, verification and rollback steps, labelled “runbook”.',
      entities: [releaseEntity(rc)],
      relatedIssueKeys: [],
      sources: searchProvenance,
    });
  } else {
    checkFreshness(runbooks);
  }

  for (const { doc, components } of [...staleDocs.values()].sort((a, b) => (a.doc.id < b.doc.id ? -1 : 1))) {
    const updated = parseDate(doc.lastUpdated);
    const age = updated ? daysBetween(updated, rc.now) : undefined;
    const covered = sortStrings(uniq(components));
    findings.push({
      fingerprint: `stale_runbook:${doc.id}`,
      kind: 'stale_runbook',
      category: 'stale_documentation',
      severity: age === undefined || age > staleAfter * 2 ? 'medium' : 'low',
      title: `Runbook “${truncate(doc.title, 60)}” is stale`,
      discovered: `“${doc.title}” was ${age === undefined ? 'never dated' : `last updated ${age} days ago`}${
        covered.length ? ` and is the newest runbook for ${listOf(covered)}` : ''
      } (policy: refresh at least every ${staleAfter} days).`,
      whyItMatters:
        'Outdated runbooks often reference retired infrastructure or obsolete rollback steps, which slows recovery when an incident occurs.',
      nextStep: `Review and update “${doc.title}”: confirm deployment, rollback and escalation steps reflect the current architecture.`,
      // Covered components are listed so a per-component runbook check never depends on trimmed document lists.
      entities: [
        { type: 'document', key: doc.id, label: doc.title, url: doc.url },
        ...covered.map((name) => ({ type: 'component' as const, key: name, label: name })),
      ],
      relatedIssueKeys: relatedToRelease(rc, issuesTouchingComponents(rc, covered)),
      sources: [doc.provenance],
    });
  }
  return findings;
}

function scopeFindings(rc: RuleContext, covered: Set<string>): DraftFinding[] {
  const issues = rc.context.issues;
  const issuesCoverage = rc.coverage.get('issues');
  if (issues.length === 0) {
    if (issuesCoverage?.state !== 'complete' && issuesCoverage?.state !== 'empty') return [];
    return [
      {
        fingerprint: `empty_release:${rc.context.release.id}`,
        kind: 'empty_release',
        category: 'incomplete_scope',
        severity: 'info',
        title: 'No work items are assigned to this release',
        discovered: `${rc.releaseName} has no work items with this fix version, so there is nothing to verify.`,
        whyItMatters: 'An empty release cannot be assessed; it may indicate that work was tracked against a different version.',
        nextStep: `Assign the work items that will ship to ${rc.releaseName} (Fix version field), then re-run the assessment.`,
        entities: [releaseEntity(rc)],
        relatedIssueKeys: [],
        sources: [],
      },
    ];
  }
  const unfinished = issues.filter((i) => i.statusCategory !== DONE && !covered.has(i.key));
  if (unfinished.length === 0) return [];
  const releaseDate = parseDate(rc.context.release.releaseDate);
  const daysToRelease = releaseDate ? daysBetween(rc.now, releaseDate) : undefined;
  const imminent = daysToRelease !== undefined && daysToRelease <= rc.policy.scope.imminentReleaseDays;
  const ratio = unfinished.length / issues.length;
  const severity: Severity = imminent ? 'high' : ratio >= rc.policy.scope.unfinishedRatioMedium ? 'medium' : 'low';
  const keys = unfinished.map((i) => i.key);
  const timing =
    daysToRelease === undefined
      ? ''
      : daysToRelease < 0
        ? ` The release date passed ${plural(-daysToRelease, 'day')} ago.`
        : imminent
          ? ` The release date is in ${plural(daysToRelease, 'day')}.`
          : '';
  return [
    {
      fingerprint: `unresolved_scope:${rc.context.release.id}`,
      kind: 'unresolved_scope',
      category: 'incomplete_scope',
      severity,
      title: `${plural(unfinished.length, 'issue')} still unfinished`,
      discovered: `${unfinished.length} of ${issues.length} work items in ${rc.releaseName} are not done: ${listOf(keys, 5)}.${timing}`,
      whyItMatters:
        'Unfinished scope either delays the release or ships untested changes; late descoping is a common source of release incidents.',
      nextStep: `Finish the remaining work items or move them to a later version before the release date.`,
      entities: [releaseEntity(rc), ...unfinished.slice(0, 20).map((i) => issueEntity(rc, i.key))],
      relatedIssueKeys: sortStrings(keys),
      sources: dedupeProvenance(unfinished.map((i) => i.provenance)),
    },
  ];
}

function evidenceFindings(rc: RuleContext): DraftFinding[] {
  const findings: DraftFinding[] = [];
  for (const category of EVIDENCE_CATEGORIES) {
    const cov = rc.coverage.get(category);
    if (!cov) continue;
    // Optional by policy: a source the team does not use is shown as such on the evidence tab, not raised as a gap.
    if (isWaivedEvidence(category, cov.state, rc.policy)) continue;
    const label = EVIDENCE_LABELS[category];
    const provenance: Provenance[] = cov.sources.map((s) => ({ source: s, fetchedAt: cov.fetchedAt ?? rc.context.collectedAt }));
    const entity: AffectedEntity = { type: 'evidence', key: category, label: capitalize(label), status: cov.state };
    if (cov.state === 'unavailable' || cov.state === 'not_configured' || cov.state === 'error') {
      findings.push({
        fingerprint: `evidence_unavailable:${category}`,
        kind: 'evidence_unavailable',
        category: 'missing_evidence',
        severity: EVIDENCE_GAP_SEVERITY[category],
        title: `${capitalize(label)} could not be checked`,
        discovered: cov.message ?? `Shipworthy could not collect ${label} for ${rc.releaseName}.`,
        whyItMatters:
          'Missing data is not proof of safety: risks in this area cannot be ruled out, so confidence in the verdict is reduced.',
        nextStep:
          cov.state === 'error'
            ? `Re-run the assessment. If the problem persists, check the app's permissions and the source's availability. ${CONNECT_GUIDANCE[category]}`
            : CONNECT_GUIDANCE[category],
        entities: [entity],
        relatedIssueKeys: [],
        sources: provenance,
      });
    } else if (cov.state === 'partial') {
      findings.push({
        fingerprint: `evidence_unavailable:${category}`,
        kind: 'evidence_unavailable',
        category: 'missing_evidence',
        severity: 'low',
        title: `${capitalize(label)} were only partially collected`,
        discovered: cov.message ?? `Some ${label} could not be collected for ${rc.releaseName}.`,
        whyItMatters: 'Partial evidence may hide risks that were not returned by the source.',
        nextStep: `Re-run the assessment; if results stay partial, check source availability. ${CONNECT_GUIDANCE[category]}`,
        entities: [entity],
        relatedIssueKeys: [],
        sources: provenance,
      });
    } else if (cov.state === 'empty' && EXTERNAL_CATEGORIES.has(category)) {
      findings.push({
        fingerprint: `evidence_not_linked:${category}`,
        kind: 'evidence_not_linked',
        category: 'missing_evidence',
        severity: 'info',
        title: `No ${label} linked to this release`,
        discovered: cov.message ?? `No ${label} are linked to the work items in ${rc.releaseName}.`,
        whyItMatters:
          'Absence of linked data does not mean there is no risk. Without it, this area cannot be verified, which lowers confidence.',
        nextStep: CONNECT_GUIDANCE[category],
        entities: [entity],
        relatedIssueKeys: [],
        sources: provenance,
      });
    }
  }
  return findings;
}

function attachRemediationHints(findings: DraftFinding[], context: ReleaseContext): DraftFinding[] {
  const hints = context.remediationHints;
  if (context.mode !== 'demo' || !hints || hints.length === 0) return findings;
  return findings.map((f) => {
    const primary = f.entities[0];
    if (!primary) return f;
    const hint = hints.find(
      (h) =>
        (!h.findingKind || h.findingKind === f.kind) &&
        h.entityType === primary.type &&
        h.entityKey.toLowerCase() === primary.key.toLowerCase(),
    );
    return hint ? { ...f, demoRemediation: { patchId: hint.patchId, label: hint.label } } : f;
  });
}

/** Group key used to keep rule output in a stable order. */
const CATEGORY_ORDER: RiskCategory[] = [
  'blocking_dependency',
  'vulnerability',
  'failed_deployment',
  'unmerged_pull_request',
  'component_health',
  'incomplete_scope',
  'component_ownership',
  'missing_runbook',
  'stale_documentation',
  'missing_evidence',
];

/**
 * Apply every deterministic rule to a normalised context. Rules never call
 * external systems and never use randomness, so identical inputs always yield
 * identical findings.
 */
export function deriveFindings(context: ReleaseContext, policy: ScoringPolicy, now: Date): DraftFinding[] {
  const rc: RuleContext = {
    context,
    policy,
    now,
    releaseName: context.release.name,
    releaseIssueKeys: new Set(context.issues.map((i) => i.key)),
    issueByKey: new Map(context.issues.map((i) => [i.key, i])),
    coverage: new Map(context.coverage.map((c) => [c.category, c])),
  };

  const dependencies = dependencyFindings(rc);
  const blockerKeys = new Set(
    dependencies.map((f) => f.entities[0]?.key).filter((k): k is string => Boolean(k)),
  );
  const blockerPriority = blockerPriorityFindings(rc, blockerKeys);

  // Issues already explained by a dependency or blocker finding are not counted
  // again as unfinished scope (duplicate-risk handling).
  const explained = new Set<string>([
    ...dependencies.flatMap((f) => f.relatedIssueKeys),
    ...blockerPriority.flatMap((f) => f.relatedIssueKeys),
  ]);

  const all: DraftFinding[] = [
    ...dependencies,
    ...blockerPriority,
    ...vulnerabilityFindings(rc),
    ...deploymentFindings(rc),
    ...buildFindings(rc),
    ...pullRequestFindings(rc),
    ...componentFindings(rc),
    ...scopeFindings(rc, explained),
    ...documentationFindings(rc),
    ...evidenceFindings(rc),
  ];

  // Final de-duplication by fingerprint: keep the most severe and merge entities.
  const byFingerprint = new Map<string, DraftFinding>();
  for (const f of all) {
    const existing = byFingerprint.get(f.fingerprint);
    if (!existing) {
      byFingerprint.set(f.fingerprint, f);
      continue;
    }
    const keep = maxSeverity(existing.severity, f.severity) === existing.severity ? existing : f;
    const entityKeys = new Set(keep.entities.map((e) => `${e.type}|${e.key}`));
    const extraEntities = (keep === existing ? f : existing).entities.filter((e) => !entityKeys.has(`${e.type}|${e.key}`));
    byFingerprint.set(f.fingerprint, {
      ...keep,
      entities: [...keep.entities, ...extraEntities],
      relatedIssueKeys: sortStrings(uniq([...existing.relatedIssueKeys, ...f.relatedIssueKeys])),
      sources: dedupeProvenance([...existing.sources, ...f.sources]),
    });
  }

  const ordered = [...byFingerprint.values()].sort((a, b) => {
    const c = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
    if (c !== 0) return c;
    return a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0;
  });
  return attachRemediationHints(ordered, context);
}

export function componentNamesInScope(components: ComponentEvidence[], issues: IssueEvidence[]): string[] {
  return components.length ? components.map((c) => c.name) : sortStrings(uniq(issues.flatMap((i) => i.components)));
}

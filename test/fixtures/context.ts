import type { Provenance } from '../../src/models/common';
import type {
  CategoryCoverage,
  ComponentEvidence,
  CoverageState,
  DependencyEvidence,
  DeploymentEvidence,
  DocumentEvidence,
  EvidenceCategory,
  IssueEvidence,
  PullRequestEvidence,
  ReleaseContext,
  VulnerabilityEvidence,
} from '../../src/models/evidence';
import { EVIDENCE_CATEGORIES } from '../../src/models/evidence';

export const NOW = new Date('2026-12-01T10:00:00.000Z');
export const NOW_ISO = NOW.toISOString();
export const DAY = 24 * 3600 * 1000;

export const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString();

export const prov = (source: Provenance['source'] = 'jira'): Provenance => ({ source, fetchedAt: NOW_ISO });

export function issue(key: string, overrides: Partial<IssueEvidence> = {}): IssueEvidence {
  return {
    key,
    id: key.replace(/\D/g, ''),
    summary: `Summary of ${key}`,
    status: 'Done',
    statusCategory: 'done',
    priority: 'Medium',
    components: ['core-api'],
    updated: daysAgo(1),
    provenance: prov(),
    ...overrides,
  };
}

export function blocker(blockerKey: string, blockedKey: string, overrides: Partial<DependencyEvidence> = {}): DependencyEvidence {
  return {
    kind: 'blocks',
    blockerKey,
    blockerSummary: `Blocking work ${blockerKey}`,
    blockerStatus: 'In Progress',
    blockerStatusCategory: 'indeterminate',
    blockedKey,
    linkType: 'Blocks',
    provenance: prov(),
    ...overrides,
  };
}

export function pullRequest(id: string, overrides: Partial<PullRequestEvidence> = {}): PullRequestEvidence {
  return { id, title: `PR ${id}`, status: 'MERGED', repository: 'acme/core', issueKeys: ['REL-1'], lastUpdated: daysAgo(1), provenance: prov('teamwork-graph'), ...overrides };
}

export function deployment(id: string, overrides: Partial<DeploymentEvidence> = {}): DeploymentEvidence {
  return {
    id,
    name: `core-api #${id}`,
    pipeline: 'core-api',
    environment: 'Staging',
    environmentType: 'staging',
    state: 'SUCCESSFUL',
    issueKeys: ['REL-1'],
    lastUpdated: daysAgo(1),
    provenance: prov('teamwork-graph'),
    ...overrides,
  };
}

export function vulnerability(id: string, overrides: Partial<VulnerabilityEvidence> = {}): VulnerabilityEvidence {
  return {
    id,
    identifier: `CVE-2026-${id}`,
    title: `Vulnerability ${id}`,
    severity: 'critical',
    status: 'OPEN',
    issueKeys: ['REL-1'],
    componentNames: ['core-api'],
    provenance: prov('teamwork-graph'),
    ...overrides,
  };
}

export function component(name: string, overrides: Partial<ComponentEvidence> = {}): ComponentEvidence {
  return { id: `cmp-${name}`, name, ownerName: 'Core team', health: 'healthy', issueKeys: [], provenance: prov(), ...overrides };
}

export function runbook(id: string, componentNames: string[], updatedDaysAgo: number, overrides: Partial<DocumentEvidence> = {}): DocumentEvidence {
  return { id, title: `Runbook ${id}`, kind: 'runbook', componentNames, lastUpdated: daysAgo(updatedDaysAgo), provenance: prov('confluence'), ...overrides };
}

export function coverageAll(state: CoverageState = 'complete', overrides: Partial<Record<EvidenceCategory, CoverageState>> = {}): CategoryCoverage[] {
  return EVIDENCE_CATEGORIES.map((category) => ({
    category,
    state: overrides[category] ?? state,
    itemCount: 1,
    sources: ['jira'],
    fetchedAt: NOW_ISO,
  }));
}

/** A healthy, fully evidenced release: the baseline every scenario modifies. */
export function healthyContext(overrides: Partial<ReleaseContext> = {}): ReleaseContext {
  return {
    release: {
      id: '10001',
      name: 'v1.0.0',
      projectKey: 'REL',
      projectName: 'Release project',
      releaseDate: '2026-12-20',
      released: false,
      archived: false,
      mode: 'live',
    },
    mode: 'live',
    collectedAt: NOW_ISO,
    issues: [issue('REL-1'), issue('REL-2'), issue('REL-3')],
    dependencies: [blocker('REL-9', 'REL-1', { blockerStatus: 'Done', blockerStatusCategory: 'done' })],
    pullRequests: [pullRequest('1')],
    builds: [{ id: 'b1', name: 'core-api main #1', pipeline: 'core-api', state: 'SUCCESSFUL', issueKeys: ['REL-1'], lastUpdated: daysAgo(1), provenance: prov('teamwork-graph') }],
    deployments: [deployment('1')],
    vulnerabilities: [vulnerability('1', { status: 'CLOSED' })],
    components: [component('core-api', { issueKeys: ['REL-1', 'REL-2', 'REL-3'] })],
    documents: [runbook('rb-core', ['core-api'], 10)],
    coverage: coverageAll('complete'),
    warnings: [],
    ...overrides,
  };
}

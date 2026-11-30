/**
 * DEMO DATA — synthetic and clearly labelled.
 *
 * This dataset powers the reproducible judge demo. It never touches the
 * customer's site, every evidence item carries `source: 'demo'`, and the UI,
 * Rovo and MCP outputs label it as demo data. Dates are relative to "now" so
 * the demo never goes stale.
 */
import type { Provenance } from '../../models/common';
import type {
  BuildEvidence,
  ComponentEvidence,
  DependencyEvidence,
  DeploymentEvidence,
  DocumentEvidence,
  IssueEvidence,
  PullRequestEvidence,
  RemediationHint,
  VulnerabilityEvidence,
} from '../../models/evidence';
import type { ReleaseSummary } from '../../models/release';
import { DAY_MS } from '../../utils/time';

export const DEMO_PROJECT_KEY = 'PAY';
export const DEMO_PROJECT_NAME = 'Payments Platform (demo)';
export const DEMO_RELEASE_RISKY = 'demo-2.4.0';
export const DEMO_RELEASE_READY = 'demo-2.5.0';
export const DEMO_SOURCE_DETAIL = 'Synthetic demo dataset — not data from this site';

export interface DemoReleaseData {
  issues: IssueEvidence[];
  dependencies: DependencyEvidence[];
  pullRequests: PullRequestEvidence[];
  builds: BuildEvidence[];
  deployments: DeploymentEvidence[];
  vulnerabilities: VulnerabilityEvidence[];
  components: ComponentEvidence[];
  documents: DocumentEvidence[];
  remediationHints: RemediationHint[];
}

export interface DemoRelease {
  summary: ReleaseSummary;
  data: DemoReleaseData;
}

export interface DemoPatch {
  id: string;
  releaseId: string;
  label: string;
  description: string;
  apply(data: DemoReleaseData, now: Date): void;
}

const iso = (date: Date): string => date.toISOString();
const ago = (now: Date, days: number, hours = 0): string => iso(new Date(now.getTime() - days * DAY_MS - hours * 3_600_000));
const ahead = (now: Date, days: number): string => iso(new Date(now.getTime() + days * DAY_MS)).slice(0, 10);

function provenance(now: Date): Provenance {
  return { source: 'demo', fetchedAt: iso(now), detail: DEMO_SOURCE_DETAIL };
}

type IssueSeed = [key: string, summary: string, status: string, category: IssueEvidence['statusCategory'], components: string[], extra?: Partial<IssueEvidence>];

function issues(now: Date, seeds: IssueSeed[]): IssueEvidence[] {
  return seeds.map(([key, summary, status, statusCategory, components, extra], index) => ({
    key,
    summary,
    status,
    statusCategory,
    priority: 'Medium',
    issueType: 'Story',
    components,
    updated: ago(now, 1 + (index % 5), index),
    provenance: provenance(now),
    ...extra,
  }));
}

function riskyRelease(now: Date): DemoRelease {
  const p = provenance(now);
  return {
    summary: {
      id: DEMO_RELEASE_RISKY,
      name: 'v2.4.0',
      description: 'Instant refunds for merchants',
      projectKey: DEMO_PROJECT_KEY,
      projectName: DEMO_PROJECT_NAME,
      releaseDate: ahead(now, 6),
      startDate: ahead(now, -24),
      released: false,
      archived: false,
      overdue: false,
      mode: 'demo',
    },
    data: {
      issues: issues(now, [
        ['PAY-201', 'Instant refunds API endpoint', 'In Progress', 'indeterminate', ['refunds-api'], { assigneeName: 'Dana Kim', priority: 'High' }],
        ['PAY-202', 'Refund ledger reconciliation job', 'In Progress', 'indeterminate', ['ledger-service'], { assigneeName: 'Luis Ortega' }],
        ['PAY-203', 'Refund status webhooks', 'Done', 'done', ['refunds-api']],
        ['PAY-204', 'Refund screen in merchant dashboard', 'Done', 'done', ['merchant-portal']],
        ['PAY-205', 'Partial refund support', 'Done', 'done', ['refunds-api']],
        ['PAY-206', 'Fraud check for refunds above 10k', 'In Review', 'indeterminate', ['risk-engine'], { assigneeName: 'Amara Osei' }],
        ['PAY-207', 'Rate limiting for refund endpoint', 'Done', 'done', ['refunds-api']],
        ['PAY-208', 'Audit log entries for refunds', 'Done', 'done', ['ledger-service']],
        ['PAY-209', 'Publish refunds OpenAPI specification', 'Done', 'done', [], { issueType: 'Task' }],
        ['PAY-210', 'Load test refunds at 2x peak traffic', 'To Do', 'new', ['refunds-api'], { issueType: 'Task' }],
        ['PAY-211', 'Feature flag for instant refunds', 'Done', 'done', ['refunds-api'], { issueType: 'Task' }],
        ['PAY-212', 'Refund email notifications', 'Done', 'done', ['merchant-portal']],
      ]),
      dependencies: [
        {
          kind: 'blocks',
          blockerKey: 'PAY-231',
          blockerSummary: 'Migrate refunds table to partitioned schema',
          blockerStatus: 'In Progress',
          blockerStatusCategory: 'indeterminate',
          blockerAssigneeName: 'Priya Natarajan',
          blockedKey: 'PAY-201',
          linkType: 'Blocks',
          provenance: p,
        },
        {
          kind: 'blocks',
          blockerKey: 'PLAT-88',
          blockerSummary: 'Upgrade ledger database to PostgreSQL 16',
          blockerStatus: 'To Do',
          blockerStatusCategory: 'new',
          blockerAssigneeName: 'Marco Silva',
          blockedKey: 'PAY-202',
          linkType: 'Blocks',
          provenance: p,
        },
        {
          kind: 'blocks',
          blockerKey: 'PAY-190',
          blockerSummary: 'Refund API design review',
          blockerStatus: 'Done',
          blockerStatusCategory: 'done',
          blockedKey: 'PAY-201',
          linkType: 'Blocks',
          provenance: p,
        },
      ],
      pullRequests: [
        pr(now, '482', 'Add idempotency keys to refund requests', 'OPEN', 'acme/refunds-api', ['PAY-201'], 'Dana Kim', 0),
        pr(now, '471', 'Reconciliation job scaffolding', 'MERGED', 'acme/ledger-service', ['PAY-202'], 'Luis Ortega', 3),
        pr(now, '475', 'Refund status webhooks', 'MERGED', 'acme/refunds-api', ['PAY-203'], 'Dana Kim', 5),
        pr(now, '477', 'Partial refunds', 'MERGED', 'acme/refunds-api', ['PAY-205'], 'Wei Zhang', 4),
        pr(now, '479', 'Merchant dashboard refund screen', 'MERGED', 'acme/merchant-portal', ['PAY-204', 'PAY-212'], 'Sofia Rossi', 6),
        pr(now, '480', 'Fraud threshold check (superseded)', 'DECLINED', 'acme/risk-engine', ['PAY-206'], 'Amara Osei', 7),
        pr(now, '481', 'Fraud threshold check v2', 'MERGED', 'acme/risk-engine', ['PAY-206'], 'Amara Osei', 2),
      ],
      builds: [
        build(now, 'refunds-api-main-1440', 'refunds-api › main #1440', 'SUCCESSFUL', ['PAY-201', 'PAY-203', 'PAY-205', 'PAY-207'], 0.2),
        build(now, 'ledger-service-main-622', 'ledger-service › main #622', 'SUCCESSFUL', ['PAY-202', 'PAY-208'], 0.5),
      ],
      deployments: [
        deployment(now, 'refunds-api-812', 'refunds-api #812', 'Staging', 'staging', 'SUCCESSFUL', ['PAY-203', 'PAY-205', 'PAY-207'], 0.1),
        deployment(now, 'refunds-api-809', 'refunds-api #809', 'Staging', 'staging', 'FAILED', ['PAY-203', 'PAY-205'], 1.2),
        deployment(now, 'ledger-service-305', 'ledger-service #305', 'Staging', 'staging', 'SUCCESSFUL', ['PAY-208'], 0.4),
      ],
      vulnerabilities: [
        {
          id: 'vuln-31337',
          identifier: 'CVE-2026-31337',
          title: 'Remote code execution in json-parse-lite before 4.2.1',
          severity: 'critical',
          status: 'OPEN',
          issueKeys: ['PAY-205'],
          componentNames: ['refunds-api'],
          introducedAt: ago(now, 4),
          provenance: p,
        },
        {
          id: 'vuln-1188',
          identifier: 'CVE-2026-1188',
          title: 'Regular expression denial of service in url-pattern',
          severity: 'medium',
          status: 'CLOSED',
          issueKeys: ['PAY-204'],
          componentNames: ['merchant-portal'],
          introducedAt: ago(now, 40),
          provenance: p,
        },
      ],
      components: [
        component(now, 'refunds-api', 'Payments Core team', 'healthy', 86, 'Production readiness scorecard 86%', ['PAY-201', 'PAY-203', 'PAY-205', 'PAY-207', 'PAY-210', 'PAY-211']),
        component(now, 'ledger-service', 'Ledger team', 'unhealthy', 41, 'Production readiness scorecard 41%: on-call rotation missing, error budget exhausted', ['PAY-202', 'PAY-208']),
        component(now, 'merchant-portal', 'Merchant Experience team', 'healthy', 92, 'Production readiness scorecard 92%', ['PAY-204', 'PAY-212']),
        component(now, 'risk-engine', 'Risk team', 'healthy', 88, 'Production readiness scorecard 88%', ['PAY-206']),
      ],
      documents: [
        runbook(now, 'doc-refunds-runbook', 'Refunds API runbook', ['refunds-api'], 12),
        runbook(now, 'doc-ledger-runbook', 'Ledger service runbook', ['ledger-service'], 214),
        runbook(now, 'doc-portal-runbook', 'Merchant portal runbook', ['merchant-portal'], 30),
        runbook(now, 'doc-risk-runbook', 'Risk engine runbook', ['risk-engine'], 45),
      ],
      remediationHints: [
        { findingKind: 'open_blocker', entityType: 'issue', entityKey: 'PAY-231', patchId: 'v240-resolve-pay-231', label: 'Simulate: resolve PAY-231' },
        { findingKind: 'open_blocker', entityType: 'issue', entityKey: 'PLAT-88', patchId: 'v240-resolve-plat-88', label: 'Simulate: resolve PLAT-88' },
        { findingKind: 'open_vulnerability', entityType: 'vulnerability', entityKey: 'CVE-2026-31337', patchId: 'v240-patch-cve', label: 'Simulate: patch and rescan' },
        { findingKind: 'open_pull_request', entityType: 'pull-request', entityKey: '482', patchId: 'v240-merge-pr-482', label: 'Simulate: merge PR' },
        { findingKind: 'unhealthy_component', entityType: 'component', entityKey: 'ledger-service', patchId: 'v240-restore-ledger', label: 'Simulate: restore health' },
        { findingKind: 'stale_runbook', entityType: 'document', entityKey: 'doc-ledger-runbook', patchId: 'v240-refresh-runbook', label: 'Simulate: update runbook' },
        { findingKind: 'unresolved_scope', entityType: 'release', entityKey: DEMO_RELEASE_RISKY, patchId: 'v240-finish-scope', label: 'Simulate: finish remaining work' },
      ],
    },
  };
}

function readyRelease(now: Date): DemoRelease {
  const p = provenance(now);
  return {
    summary: {
      id: DEMO_RELEASE_READY,
      name: 'v2.5.0',
      description: 'Multi-currency payouts',
      projectKey: DEMO_PROJECT_KEY,
      projectName: DEMO_PROJECT_NAME,
      releaseDate: ahead(now, 4),
      startDate: ahead(now, -30),
      released: false,
      archived: false,
      overdue: false,
      mode: 'demo',
    },
    data: {
      issues: issues(now, [
        ['PAY-301', 'Payout currency selection for merchants', 'Done', 'done', ['payouts-service'], { priority: 'High' }],
        ['PAY-302', 'FX rate snapshot at payout time', 'Done', 'done', ['fx-rates']],
        ['PAY-303', 'Multi-currency payout ledger entries', 'Done', 'done', ['payouts-service']],
        ['PAY-304', 'Payout statements show settlement currency', 'Done', 'done', ['payouts-service']],
        ['PAY-305', 'Currency rounding rules per ISO 4217', 'Done', 'done', ['fx-rates']],
        ['PAY-306', 'Alerting for stale FX rates', 'Done', 'done', ['fx-rates'], { issueType: 'Task' }],
        ['PAY-307', 'Payout API versioning', 'Done', 'done', ['payouts-service']],
        ['PAY-308', 'Merchant docs for multi-currency payouts', 'Done', 'done', [], { issueType: 'Task' }],
        ['PAY-309', 'Payouts dashboard currency filter', 'Done', 'done', ['payouts-service']],
      ]),
      dependencies: [
        {
          kind: 'blocks',
          blockerKey: 'PAY-320',
          blockerSummary: 'Agree currency conversion service contract',
          blockerStatus: 'Done',
          blockerStatusCategory: 'done',
          blockedKey: 'PAY-302',
          linkType: 'Blocks',
          provenance: p,
        },
      ],
      pullRequests: [
        pr(now, '501', 'Payout currency selection', 'MERGED', 'acme/payouts-service', ['PAY-301'], 'Hana Sato', 6),
        pr(now, '503', 'FX rate snapshot', 'MERGED', 'acme/fx-rates', ['PAY-302'], 'Ibrahim Musa', 5),
        pr(now, '504', 'Multi-currency ledger entries', 'MERGED', 'acme/payouts-service', ['PAY-303', 'PAY-304'], 'Hana Sato', 4),
        pr(now, '506', 'ISO 4217 rounding', 'MERGED', 'acme/fx-rates', ['PAY-305', 'PAY-306'], 'Ibrahim Musa', 3),
        pr(now, '508', 'Payout API v2', 'MERGED', 'acme/payouts-service', ['PAY-307', 'PAY-309'], 'Chloe Martin', 2),
      ],
      builds: [
        build(now, 'payouts-service-main-905', 'payouts-service › main #905', 'SUCCESSFUL', ['PAY-301', 'PAY-303', 'PAY-307'], 0.1),
        build(now, 'fx-rates-main-311', 'fx-rates › main #311', 'SUCCESSFUL', ['PAY-302', 'PAY-305'], 0.3),
      ],
      deployments: [
        deployment(now, 'payouts-service-215', 'payouts-service #215', 'Staging', 'staging', 'SUCCESSFUL', ['PAY-301', 'PAY-303', 'PAY-307'], 0.12),
        deployment(now, 'fx-rates-88', 'fx-rates #88', 'Staging', 'staging', 'SUCCESSFUL', ['PAY-302', 'PAY-305'], 0.2),
        deployment(now, 'fx-rates-87', 'fx-rates #87', 'Production', 'production', 'SUCCESSFUL', ['PAY-306'], 2),
      ],
      vulnerabilities: [
        {
          id: 'vuln-2207',
          identifier: 'CVE-2026-2207',
          title: 'Information exposure through verbose log formatter',
          severity: 'low',
          status: 'OPEN',
          issueKeys: [],
          componentNames: ['payouts-service'],
          introducedAt: ago(now, 9),
          provenance: p,
        },
        {
          id: 'vuln-1904',
          identifier: 'CVE-2026-1904',
          title: 'Prototype pollution in deep-merge utility',
          severity: 'high',
          status: 'CLOSED',
          issueKeys: ['PAY-302'],
          componentNames: ['fx-rates'],
          introducedAt: ago(now, 21),
          provenance: p,
        },
      ],
      components: [
        component(now, 'payouts-service', 'Payouts team', 'healthy', 91, 'Production readiness scorecard 91%', ['PAY-301', 'PAY-303', 'PAY-304', 'PAY-307', 'PAY-309']),
        component(now, 'fx-rates', 'Treasury Engineering', 'healthy', 95, 'Production readiness scorecard 95%', ['PAY-302', 'PAY-305', 'PAY-306']),
      ],
      documents: [
        runbook(now, 'doc-payouts-runbook', 'Payouts service runbook', ['payouts-service'], 6),
        runbook(now, 'doc-fx-runbook', 'FX rates runbook', ['fx-rates'], 20),
      ],
      remediationHints: [
        { findingKind: 'open_vulnerability', entityType: 'vulnerability', entityKey: 'CVE-2026-2207', patchId: 'v250-patch-low-cve', label: 'Simulate: patch and rescan' },
      ],
    },
  };
}

function pr(
  now: Date,
  id: string,
  title: string,
  status: PullRequestEvidence['status'],
  repository: string,
  issueKeys: string[],
  author: string,
  daysAgo: number,
): PullRequestEvidence {
  return { id, title, status, repository, issueKeys, author, lastUpdated: ago(now, daysAgo, 2), provenance: provenance(now) };
}

function build(now: Date, id: string, name: string, state: BuildEvidence['state'], issueKeys: string[], daysAgo: number): BuildEvidence {
  const pipeline = name.replace(/\s*#\d+$/, '');
  return { id, name, pipeline, state, issueKeys, lastUpdated: ago(now, daysAgo), provenance: provenance(now) };
}

function deployment(
  now: Date,
  id: string,
  name: string,
  environment: string,
  environmentType: DeploymentEvidence['environmentType'],
  state: DeploymentEvidence['state'],
  issueKeys: string[],
  daysAgo: number,
): DeploymentEvidence {
  const pipeline = name.replace(/\s*#\d+$/, '');
  return { id, name, pipeline, environment, environmentType, state, issueKeys, lastUpdated: ago(now, daysAgo), provenance: provenance(now) };
}

function component(
  now: Date,
  name: string,
  ownerName: string | undefined,
  health: ComponentEvidence['health'],
  healthScore: number,
  healthDetail: string,
  issueKeys: string[],
): ComponentEvidence {
  return { id: `cmp-${name}`, name, ownerName, health, healthScore, healthDetail, issueKeys, provenance: provenance(now) };
}

function runbook(now: Date, id: string, title: string, componentNames: string[], updatedDaysAgo: number): DocumentEvidence {
  return { id, title, kind: 'runbook', componentNames, lastUpdated: ago(now, updatedDaysAgo), space: 'Payments Engineering', provenance: provenance(now) };
}

export function buildDemoReleases(now: Date): DemoRelease[] {
  return [riskyRelease(now), readyRelease(now)];
}

const setIssueDone = (data: DemoReleaseData, keys: string[]): void => {
  for (const issue of data.issues) {
    if (keys.includes(issue.key)) {
      issue.status = 'Done';
      issue.statusCategory = 'done';
    }
  }
};

const resolveBlocker = (data: DemoReleaseData, blockerKey: string): void => {
  for (const dep of data.dependencies) {
    if (dep.blockerKey === blockerKey) {
      dep.blockerStatus = 'Done';
      dep.blockerStatusCategory = 'done';
    }
  }
};

/** Reversible, demo-only remediation steps used to demonstrate re-assessment. */
export const DEMO_PATCHES: readonly DemoPatch[] = [
  {
    id: 'v240-resolve-pay-231',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Resolve PAY-231',
    description: 'Marks the partitioned-schema migration (PAY-231) as Done, unblocking PAY-201.',
    apply: (data) => resolveBlocker(data, 'PAY-231'),
  },
  {
    id: 'v240-resolve-plat-88',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Resolve PLAT-88',
    description: 'Marks the ledger database upgrade (PLAT-88) as Done, unblocking PAY-202.',
    apply: (data) => resolveBlocker(data, 'PLAT-88'),
  },
  {
    id: 'v240-patch-cve',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Patch CVE-2026-31337',
    description: 'Upgrades json-parse-lite and records a clean rescan, closing the critical vulnerability.',
    apply: (data) => {
      for (const v of data.vulnerabilities) if (v.identifier === 'CVE-2026-31337') v.status = 'CLOSED';
    },
  },
  {
    id: 'v240-merge-pr-482',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Merge PR #482',
    description: 'Merges the idempotency-key pull request after review.',
    apply: (data, now) => {
      for (const p of data.pullRequests) {
        if (p.id === '482') {
          p.status = 'MERGED';
          p.lastUpdated = now.toISOString();
        }
      }
    },
  },
  {
    id: 'v240-restore-ledger',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Restore ledger-service health',
    description: 'Adds the on-call rotation and restores the error budget; scorecard returns to 82%.',
    apply: (data) => {
      for (const c of data.components) {
        if (c.name === 'ledger-service') {
          c.health = 'healthy';
          c.healthScore = 82;
          c.healthDetail = 'Production readiness scorecard 82%';
        }
      }
    },
  },
  {
    id: 'v240-refresh-runbook',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Update ledger runbook',
    description: 'Reviews the ledger service runbook so it reflects the PostgreSQL 16 rollback steps.',
    apply: (data, now) => {
      for (const d of data.documents) if (d.id === 'doc-ledger-runbook') d.lastUpdated = now.toISOString();
    },
  },
  {
    id: 'v240-finish-scope',
    releaseId: DEMO_RELEASE_RISKY,
    label: 'Finish remaining work',
    description: 'Completes the remaining v2.4.0 work items.',
    apply: (data) => setIssueDone(data, data.issues.map((i) => i.key)),
  },
  {
    id: 'v250-patch-low-cve',
    releaseId: DEMO_RELEASE_READY,
    label: 'Patch CVE-2026-2207',
    description: 'Upgrades the log formatter, closing the low-severity vulnerability.',
    apply: (data) => {
      for (const v of data.vulnerabilities) if (v.identifier === 'CVE-2026-2207') v.status = 'CLOSED';
    },
  },
];

export function findDemoPatch(patchId: string): DemoPatch | undefined {
  return DEMO_PATCHES.find((p) => p.id === patchId);
}

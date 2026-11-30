import type { CategoryCoverage, EvidenceCategory, ReleaseContext } from '../../models/evidence';
import { EVIDENCE_CATEGORIES } from '../../models/evidence';
import type { ReleaseSummary } from '../../models/release';
import type { ContextProvider, IssueReleaseLookup } from '../types';
import { DEMO_PATCHES, DEMO_PROJECT_KEY, DEMO_SOURCE_DETAIL, buildDemoReleases, type DemoReleaseData } from './dataset';

export interface DemoStateReader {
  getAppliedPatches(): Promise<string[]>;
}

const CATEGORY_DATA: Record<EvidenceCategory, keyof DemoReleaseData> = {
  issues: 'issues',
  dependencies: 'dependencies',
  pullRequests: 'pullRequests',
  builds: 'builds',
  deployments: 'deployments',
  vulnerabilities: 'vulnerabilities',
  components: 'components',
  documentation: 'documents',
};

/**
 * Serves the synthetic demo workspace. Remediation is simulated by applying
 * stored patches to a fresh copy of the dataset, so the engine re-derives
 * findings from changed evidence exactly as it would for live data.
 */
export class DemoContextProvider implements ContextProvider {
  readonly mode = 'demo' as const;

  constructor(
    private readonly state: DemoStateReader,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listReleases(): Promise<ReleaseSummary[]> {
    return buildDemoReleases(this.clock()).map((r) => r.summary);
  }

  async getRelease(_projectKey: string, releaseId: string): Promise<ReleaseSummary | undefined> {
    return buildDemoReleases(this.clock()).find((r) => r.summary.id === releaseId)?.summary;
  }

  async collect(release: ReleaseSummary): Promise<ReleaseContext> {
    const now = this.clock();
    const demo = buildDemoReleases(now).find((r) => r.summary.id === release.id);
    if (!demo) throw new Error(`Unknown demo release ${release.id}`);
    const applied = new Set(await this.state.getAppliedPatches());
    const data: DemoReleaseData = structuredClone(demo.data);
    for (const patch of DEMO_PATCHES) {
      if (patch.releaseId === release.id && applied.has(patch.id)) patch.apply(data, now);
    }
    const fetchedAt = now.toISOString();
    const coverage: CategoryCoverage[] = EVIDENCE_CATEGORIES.map((category) => ({
      category,
      state: 'complete',
      itemCount: (data[CATEGORY_DATA[category]] as unknown[]).length,
      sources: ['demo'],
      fetchedAt,
      message: DEMO_SOURCE_DETAIL,
    }));
    return {
      release: demo.summary,
      mode: 'demo',
      collectedAt: fetchedAt,
      issues: data.issues,
      dependencies: data.dependencies,
      pullRequests: data.pullRequests,
      builds: data.builds,
      deployments: data.deployments,
      vulnerabilities: data.vulnerabilities,
      components: data.components,
      documents: data.documents,
      coverage,
      warnings: [],
      remediationHints: data.remediationHints.filter((h) => !applied.has(h.patchId)),
    };
  }

  async findIssueReleases(issueKey: string): Promise<IssueReleaseLookup | undefined> {
    const key = issueKey.trim().toUpperCase();
    for (const r of buildDemoReleases(this.clock())) {
      const issue = r.data.issues.find((i) => i.key === key);
      if (issue) return { issue, releases: [r.summary], projectKey: DEMO_PROJECT_KEY };
    }
    return undefined;
  }
}

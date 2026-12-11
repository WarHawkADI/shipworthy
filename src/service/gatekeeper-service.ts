import { assessRelease, refreshAssessment, summarizeAssessment } from '../core/assessment';
import { computeDelta } from '../core/delta';
import { buildIssueRiskView, isIssueScopeCapped, wasIssueAssessed } from '../core/issue-risk';
import { OPTIONAL_EVIDENCE_CATEGORIES, normalizeOptionalCategories, resolvePolicy, type PolicyOverrides } from '../core/policy';
import {
  buildConsistencyProof,
  buildInclusionProof,
  computeDecisionLeafHash,
  GENESIS_HASH,
  merkleTreeHash,
  verifyAuditTrail,
  verifyConsistencyProof,
  verifyInclusionProof,
} from '../core/transparency';
import { matchFindings, projectionInput, projectOutcome } from '../core/what-if';
import { DEMO_PROJECT_KEY, DEMO_PROJECT_NAME, findDemoPatch } from '../integrations/demo/dataset';
import { RUNBOOK_LABEL_PATTERN } from '../integrations/confluence/runbook-label';
import type { ContextProvider } from '../integrations/types';
import type { ReleaseAssessment } from '../models/assessment';
import type { DataSourceMode } from '../models/common';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import type { ReleaseSummary } from '../models/release';
import { AppError, forbidden, notFound } from '../security/errors';
import { ValidationError, parseJustification } from '../security/validation';
import { AssessmentRepository, type AssessmentScope } from '../storage/assessments';
import { DecisionRepository } from '../storage/decisions';
import { DemoStateRepository } from '../storage/demo-state';
import type { KeyValueStore } from '../storage/kv';
import { SettingsRepository, type AppSettings } from '../storage/settings';
import { digestOf } from '../utils/hash';
import { minutesBetween, parseDate } from '../utils/time';
import { round1 } from '../utils/text';
import type {
  AssessmentResponse,
  AuditTrailVerificationResponse,
  BootstrapResponse,
  DecisionDigest,
  DecisionPermission,
  DemoStateResponse,
  IssueRiskResponse,
  OptimizePlanResponse,
  PublicSettings,
  RecordDecisionRequest,
  ReleaseListItem,
  ReleaseListResponse,
  Viewer,
  WhatIfResponse,
} from './contracts';
import { demoPatchCatalog } from './demo-catalog';

export interface AccessControl {
  canRecordDecision(projectKey: string, permission: DecisionPermission): Promise<boolean>;
  isSiteAdmin(): Promise<boolean>;
  resolveViewerName(): Promise<string | undefined>;
}

export interface ServiceDeps {
  store: KeyValueStore;
  clock: () => Date;
  viewer: Viewer;
  demoProvider: (state: DemoStateRepository) => ContextProvider;
  liveProvider?: (settings: AppSettings) => ContextProvider;
  access: AccessControl;
  /** Deployment-time inputs affecting collection (for example TWG query keys and issue limits). */
  evidenceRevision?: string;
}

export interface AssessOptions {
  /** Always collect fresh evidence. */
  force?: boolean;
  /** With `force`, return an assessment produced in the last few seconds instead of re-collecting (anti-spam). */
  throttle?: boolean;
  /** Reuse a cached assessment younger than this many minutes. */
  maxAgeMinutes?: number;
}

/** A forced re-assessment within this window returns the assessment that was just produced. */
const REASSESS_THROTTLE_SECONDS = 15;
const DECISION_EVIDENCE_MAX_AGE_MINUTES = 60;
const LIST_STALE_MINUTES = 24 * 60;

const DECISION_PERMISSIONS: readonly DecisionPermission[] = ['EDIT_ISSUES', 'ADMINISTER_PROJECTS'];

function ageMinutes(iso: string, now: Date): number {
  const d = parseDate(iso);
  return d ? minutesBetween(d, now) : Number.POSITIVE_INFINITY;
}

function digest(record: DecisionRecord | undefined): DecisionDigest | undefined {
  if (!record) return undefined;
  return {
    decision: record.decision,
    decidedAt: record.decidedAt,
    actorName: record.actor.displayName,
    overridesRecommendation: record.overridesRecommendation,
  };
}

function normalizeReleaseName(name: string): string {
  return name.trim().toLowerCase().replace(/^v(?=\d)/, '');
}

/**
 * The single application service used by the Jira UI resolvers, Rovo actions
 * and MCP tools. All of them get identical scores because they all call
 * `assessRelease` here with the same policy.
 */
export class GatekeeperService {
  private readonly assessments: AssessmentRepository;
  private readonly decisions: DecisionRepository;
  private readonly settingsRepo: SettingsRepository;
  readonly demoState: DemoStateRepository;
  private settingsCache?: AppSettings;
  private readonly providers = new Map<DataSourceMode, ContextProvider>();

  constructor(private readonly deps: ServiceDeps) {
    this.assessments = new AssessmentRepository(deps.store);
    this.decisions = new DecisionRepository(deps.store);
    this.settingsRepo = new SettingsRepository(deps.store);
    this.demoState = new DemoStateRepository(deps.store, deps.clock);
  }

  // -------------------------------------------------------------------------
  // Infrastructure helpers
  // -------------------------------------------------------------------------

  private now(): Date {
    return this.deps.clock();
  }

  async settings(): Promise<AppSettings> {
    if (!this.settingsCache) this.settingsCache = await this.settingsRepo.get();
    return this.settingsCache;
  }

  async policy(): Promise<ScoringPolicy> {
    return resolvePolicy((await this.settings()).policy);
  }

  private evidenceConfigVersionFor(mode: DataSourceMode, settings: AppSettings): string {
    if (mode === 'demo') return 'demo';
    return `live.${digestOf({
      runbookLabel: settings.runbookLabel,
      deploymentRevision: this.deps.evidenceRevision ?? 'default',
    }).slice(0, 12)}`;
  }

  private async evidenceConfigVersion(mode: DataSourceMode): Promise<string> {
    return this.evidenceConfigVersionFor(mode, await this.settings());
  }

  private async provider(mode: DataSourceMode): Promise<ContextProvider> {
    const existing = this.providers.get(mode);
    if (existing) return existing;
    let created: ContextProvider;
    if (mode === 'demo') {
      created = this.deps.demoProvider(this.demoState);
    } else {
      if (!this.deps.liveProvider) {
        throw new AppError('UNAVAILABLE', 'Live data is not available in this environment.', 'Switch to the demo workspace.');
      }
      created = this.deps.liveProvider(await this.settings());
    }
    this.providers.set(mode, created);
    return created;
  }

  private scope(mode: DataSourceMode): AssessmentScope {
    if (mode === 'live' && !this.deps.viewer.accountId) {
      throw forbidden('Live assessments require a signed-in Atlassian user.');
    }
    return { mode, viewerId: this.deps.viewer.accountId };
  }

  private demoProject(mode: DataSourceMode, projectKey: string | undefined): string {
    if (mode === 'demo') return DEMO_PROJECT_KEY;
    if (!projectKey) throw new ValidationError('projectKey is required', 'projectKey');
    return projectKey;
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  async bootstrap(input: { mode: DataSourceMode; projectKey?: string; issueKey?: string }): Promise<BootstrapResponse> {
    const settings = await this.settings();
    const policy = await this.policy();
    const [displayName, canEditSettings, canRecordDecision] = await Promise.all([
      this.deps.access.resolveViewerName().catch(() => undefined),
      this.deps.access.isSiteAdmin().catch(() => false),
      input.mode === 'demo'
        ? Promise.resolve(true)
        : input.projectKey
          ? this.deps.access.canRecordDecision(input.projectKey, settings.decisionPermission).catch(() => false)
          : Promise.resolve(false),
    ]);
    return {
      mode: input.mode,
      projectKey: input.mode === 'demo' ? DEMO_PROJECT_KEY : input.projectKey,
      projectName: input.mode === 'demo' ? DEMO_PROJECT_NAME : undefined,
      issueKey: input.issueKey,
      viewer: { accountId: this.deps.viewer.accountId, displayName: displayName ?? this.deps.viewer.displayName },
      capabilities: {
        canRecordDecision,
        canEditSettings,
        decisionHint: canRecordDecision
          ? undefined
          : `Recording decisions requires the ${settings.decisionPermission === 'EDIT_ISSUES' ? 'Edit work items' : 'Administer projects'} permission in this project.`,
      },
      demo: {
        projectKey: DEMO_PROJECT_KEY,
        projectName: DEMO_PROJECT_NAME,
        appliedPatches: await this.demoState.getAppliedPatches(),
        patches: demoPatchCatalog(),
      },
      policy,
      settings: this.publicSettings(settings, policy),
    };
  }

  async listReleases(mode: DataSourceMode, projectKeyInput: string | undefined, includeReleased = false): Promise<ReleaseListResponse> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const provider = await this.provider(mode);
    const releases = await provider.listReleases(projectKey, { includeReleased });
    const scope = this.scope(mode);
    const [summaries, latestDecisions, policy, evidenceConfigVersion] = await Promise.all([
      this.assessments.listSummaries(scope, projectKey),
      this.decisions.latestByRelease(mode, projectKey),
      this.policy(),
      this.evidenceConfigVersion(mode),
    ]);
    const now = this.now();
    const items: ReleaseListItem[] = releases.map((release) => {
      const indexed = summaries.get(release.id);
      const cached =
        indexed?.summary.policyVersion === policy.version &&
        indexed.summary.evidenceConfigVersion === evidenceConfigVersion
          ? indexed
          : undefined;
      const age = cached ? ageMinutes(cached.summary.assessedAt, now) : undefined;
      return {
        release,
        latest: cached && age !== undefined ? { ...cached.summary, stale: age > LIST_STALE_MINUTES, ageMinutes: age } : undefined,
        latestDecision: digest(latestDecisions.get(release.id)),
      };
    });
    return {
      mode,
      projectKey,
      projectName: releases[0]?.projectName ?? (mode === 'demo' ? DEMO_PROJECT_NAME : undefined),
      releases: items,
      generatedAt: now.toISOString(),
    };
  }

  async getRelease(mode: DataSourceMode, projectKeyInput: string | undefined, releaseId: string): Promise<ReleaseSummary> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const release = await (await this.provider(mode)).getRelease(projectKey, releaseId);
    if (!release) throw notFound(`Release ${releaseId} was not found in project ${projectKey}, or you do not have access to it.`);
    return release;
  }

  /** Resolve a human reference ("v2.4.0", "2.4.0" or an ID) to a release. Used by agent actions. */
  async resolveReleaseRef(mode: DataSourceMode, projectKeyInput: string | undefined, ref: string): Promise<ReleaseSummary> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const releases = await (await this.provider(mode)).listReleases(projectKey, { includeReleased: true });
    const byId = releases.find((r) => r.id === ref);
    if (byId) return byId;
    const wanted = normalizeReleaseName(ref);
    const matches = releases.filter((r) => normalizeReleaseName(r.name) === wanted);
    if (matches.length === 1 && matches[0]) return matches[0];
    const available = releases.slice(0, 15).map((r) => `${r.name} (id ${r.id})`).join(', ');
    if (matches.length > 1) {
      throw new AppError('VALIDATION', `More than one release in ${projectKey} is named "${ref}".`, `Use the release ID instead: ${available}`);
    }
    throw notFound(
      `No release named "${ref}" was found in ${projectKey}${mode === 'demo' ? ' (demo workspace)' : ''}.`,
      available ? `Available releases: ${available}` : 'This project has no unarchived releases.',
    );
  }

  async assess(mode: DataSourceMode, projectKeyInput: string | undefined, releaseId: string, options: AssessOptions = {}): Promise<AssessmentResponse> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const release = await this.getRelease(mode, projectKey, releaseId);
    const scope = this.scope(mode);
    const policy = await this.policy();
    const evidenceConfigVersion = await this.evidenceConfigVersion(mode);
    const now = this.now();
    const previous = await this.assessments.getLatest(scope, projectKey, release.id);
    const previousAge = previous ? ageMinutes(previous.assessedAt, now) : Number.POSITIVE_INFINITY;
    const previousAgeSeconds = previous ? (now.getTime() - (parseDate(previous.assessedAt)?.getTime() ?? 0)) / 1000 : Number.POSITIVE_INFINITY;
    const samePolicy = previous?.policyVersion === policy.version;
    const sameEvidenceConfig = previous?.evidenceConfigVersion === evidenceConfigVersion;

    const reuse =
      previous &&
      samePolicy &&
      sameEvidenceConfig &&
      ((!options.force && previousAge <= (options.maxAgeMinutes ?? Number.POSITIVE_INFINITY)) ||
        (options.force &&
          options.throttle &&
          previousAgeSeconds >= 0 &&
          previousAgeSeconds < REASSESS_THROTTLE_SECONDS));
    if (previous && reuse) {
      return this.respond(scope, refreshAssessment(previous, now, policy), true, policy, evidenceConfigVersion);
    }

    const context = await (await this.provider(mode)).collect(release);
    let assessment = assessRelease(context, { policy, now: this.now(), evidenceConfigVersion });
    if (previous && samePolicy && sameEvidenceConfig) assessment = { ...assessment, delta: computeDelta(previous, assessment) };
    const stored = await this.assessments.save(scope, assessment, summarizeAssessment(assessment));
    // A settings save can occur while this invocation is collecting evidence.
    // Re-read after collection so a response from one invocation cannot publish
    // an assessment scored under a superseded policy.
    const currentSettings = await this.settingsRepo.get();
    this.settingsCache = currentSettings;
    this.providers.delete('live');
    const currentPolicy = resolvePolicy(currentSettings.policy);
    const currentEvidenceConfigVersion = this.evidenceConfigVersionFor(mode, currentSettings);
    if (stored.policyVersion !== currentPolicy.version || stored.evidenceConfigVersion !== currentEvidenceConfigVersion) {
      // A concurrent save may have committed a result produced under newer settings.
      // Re-enter through the normal cache gate so the response and assessment never mix policies.
      return this.assess(mode, projectKey, release.id, { force: true });
    }
    return this.respond(scope, stored, false, currentPolicy, currentEvidenceConfigVersion);
  }

  private async respond(
    scope: AssessmentScope,
    assessment: ReleaseAssessment,
    fromCache: boolean,
    policy: ScoringPolicy,
    evidenceConfigVersion: string,
  ): Promise<AssessmentResponse> {
    const { projectKey, id } = assessment.release;
    const [history, decisions] = await Promise.all([
      this.assessments.listHistory(scope, projectKey, id),
      this.decisions.list(scope.mode, projectKey, id),
    ]);
    return {
      assessment,
      history: history.filter(
        (item) => item.policyVersion === policy.version && item.evidenceConfigVersion === evidenceConfigVersion,
      ),
      decisions,
      auditVerification: verifyAuditTrail(decisions),
      fromCache,
      policy,
    };
  }

  /** Latest stored assessment, re-evaluated for freshness, or undefined. */
  async cachedAssessment(mode: DataSourceMode, projectKeyInput: string | undefined, releaseId: string): Promise<AssessmentResponse | undefined> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const release = await this.getRelease(mode, projectKey, releaseId);
    const scope = this.scope(mode);
    const cached = await this.assessments.getLatest(scope, projectKey, release.id);
    if (!cached) return undefined;
    const policy = await this.policy();
    const evidenceConfigVersion = await this.evidenceConfigVersion(mode);
    if (cached.policyVersion !== policy.version || cached.evidenceConfigVersion !== evidenceConfigVersion) return undefined;
    return this.respond(scope, refreshAssessment(cached, this.now(), policy), true, policy, evidenceConfigVersion);
  }

  async issueRisk(
    mode: DataSourceMode,
    issueKey: string,
    options: { releaseId?: string; assessIfMissing?: boolean; maxAgeMinutes?: number; force?: boolean } = {},
  ): Promise<IssueRiskResponse> {
    const provider = await this.provider(mode);
    const lookup = await provider.findIssueReleases(issueKey);
    if (!lookup) throw notFound(`Work item ${issueKey} was not found, or you do not have access to it.`);
    const releases = lookup.releases;
    if (releases.length === 0) return { mode, issueKey, releases: [] };
    const selected = options.releaseId ? releases.find((r) => r.id === options.releaseId) : releases[0];
    if (!selected) throw notFound(`${issueKey} is not part of release ${options.releaseId}.`);
    // Jira resolves a moved work item to its current key, which is the key the assessment scope uses.
    const key = lookup.issue.key.toUpperCase() || issueKey;
    const scope = this.scope(mode);
    const policy = await this.policy();
    const evidenceConfigVersion = await this.evidenceConfigVersion(mode);
    let assessment = await this.assessments.getLatest(scope, lookup.projectKey, selected.id);
    if (
      assessment &&
      (assessment.policyVersion !== policy.version || assessment.evidenceConfigVersion !== evidenceConfigVersion)
    ) {
      assessment = undefined;
    }
    if (options.force) {
      assessment = (await this.assess(mode, lookup.projectKey, selected.id, { force: true, throttle: true })).assessment;
    } else if (options.assessIfMissing) {
      const tooOld =
        !assessment || (options.maxAgeMinutes !== undefined && ageMinutes(assessment.assessedAt, this.now()) > options.maxAgeMinutes);
      if (tooOld) {
        assessment = (await this.assess(mode, lookup.projectKey, selected.id, { maxAgeMinutes: options.maxAgeMinutes })).assessment;
      } else if (assessment && !wasIssueAssessed(assessment, key) && !isIssueScopeCapped(assessment)) {
        // A cached assessment that never saw this work item (for example, it joined the release later) cannot
        // describe its risk. Re-collecting cannot help when the scope was capped at the analysis limit.
        assessment = (await this.assess(mode, lookup.projectKey, selected.id, { force: true, throttle: true })).assessment;
      }
    }
    if (!assessment) return { mode, issueKey, releases, selectedReleaseId: selected.id, needsAssessment: true };
    const refreshed = refreshAssessment(assessment, this.now(), policy);
    return { mode, issueKey, releases, selectedReleaseId: selected.id, view: buildIssueRiskView(refreshed, key, lookup.issue) };
  }

  /**
   * Deterministic what-if: the projected score and verdict if the referenced
   * findings were resolved, computed by the same engine with today's evidence.
   * References are finding ids, plan step ids or primary entity keys.
   */
  async simulateFixes(
    mode: DataSourceMode,
    projectKeyInput: string | undefined,
    releaseId: string,
    references: string[],
    options: { maxAgeMinutes: number },
  ): Promise<WhatIfResponse> {
    // Reuses evidence younger than maxAgeMinutes, like the readiness report, so both answers describe the same assessment.
    const { assessment } = await this.assess(mode, projectKeyInput, releaseId, { maxAgeMinutes: options.maxAgeMinutes });
    const { matches, unmatched } = matchFindings(assessment.findings, references);
    const resolved = new Set(matches.flatMap((m) => m.findings.map((f) => f.fingerprint)));
    return {
      mode,
      release: assessment.release,
      assessmentId: assessment.assessmentId,
      assessedAt: assessment.assessedAt,
      current: {
        score: assessment.score,
        riskLevel: assessment.riskLevel,
        status: assessment.readiness.status,
        remainingGates: assessment.gatingFingerprints.length,
      },
      projected: projectOutcome(projectionInput(assessment), resolved, await this.policy()),
      resolved: matches.map((m) => ({
        reference: m.reference,
        findings: m.findings.map((f) => ({ id: f.fingerprint, title: f.title, points: round1(f.contribution), gating: f.gating })),
      })),
      unmatched,
    };
  }

  async listDecisions(mode: DataSourceMode, projectKeyInput: string | undefined, releaseId: string): Promise<DecisionRecord[]> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    // Confirms the caller can see the release before revealing its audit trail.
    const release = await this.getRelease(mode, projectKey, releaseId);
    return this.decisions.list(mode, projectKey, release.id);
  }

  /**
   * Exact monotone Pareto actionable recourse and Picard-closed Fix-vs-Descope
   * release scope optimization, computed by the deterministic engine.
   */
  async optimizePlan(
    mode: DataSourceMode,
    projectKeyInput: string | undefined,
    releaseId: string,
    options: { maxAgeMinutes: number },
  ): Promise<OptimizePlanResponse> {
    const { assessment } = await this.assess(mode, projectKeyInput, releaseId, { maxAgeMinutes: options.maxAgeMinutes });
    return {
      mode,
      release: assessment.release,
      assessmentId: assessment.assessmentId,
      assessedAt: assessment.assessedAt,
      current: {
        score: assessment.score,
        riskLevel: assessment.riskLevel,
        status: assessment.readiness.status,
        remainingGates: assessment.gatingFingerprints.length,
      },
      evidential: assessment.evidential,
      recourse: assessment.recourse,
    };
  }

  /**
   * Verify the append-only decision trail with RFC 9162 Merkle inclusion and
   * consistency proofs and return the latest SLSA VSA readiness certificate for
   * zero-egress pull-based witnessing.
   */
  async verifyAudit(
    mode: DataSourceMode,
    projectKeyInput: string | undefined,
    releaseId: string,
  ): Promise<AuditTrailVerificationResponse> {
    const projectKey = this.demoProject(mode, projectKeyInput);
    const release = await this.getRelease(mode, projectKey, releaseId);
    const [cached, decisions] = await Promise.all([
      this.cachedAssessment(mode, projectKey, release.id),
      this.decisions.list(mode, projectKey, release.id),
    ]);
    const verification = verifyAuditTrail(decisions);
    const ordered = [...decisions].sort((a, b) => a.sequence - b.sequence);
    const leaves: string[] = [];
    let prev = GENESIS_HASH;
    for (const rec of ordered) {
      const lh = rec.leafHash ?? computeDecisionLeafHash(rec, prev);
      leaves.push(lh);
      prev = lh;
    }

    let latestInclusionProof: AuditTrailVerificationResponse['latestInclusionProof'];
    if (leaves.length > 0) {
      const leafIndex = leaves.length - 1;
      const proof = buildInclusionProof(leaves, leafIndex);
      const leafHash = leaves[leafIndex] as string;
      latestInclusionProof = {
        leafIndex,
        treeSize: leaves.length,
        leafHash,
        proof,
        verified: verifyInclusionProof(leafHash, leafIndex, leaves.length, proof, verification.merkleRoot),
      };
    }

    let latestConsistencyProof: AuditTrailVerificationResponse['latestConsistencyProof'];
    if (leaves.length >= 2) {
      const firstSize = leaves.length - 1;
      const secondSize = leaves.length;
      const firstRoot = merkleTreeHash(leaves.slice(0, firstSize));
      const secondRoot = verification.merkleRoot;
      const proof = buildConsistencyProof(leaves, firstSize, secondSize);
      latestConsistencyProof = {
        firstSize,
        secondSize,
        firstRoot,
        secondRoot,
        proof,
        verified: verifyConsistencyProof(firstSize, secondSize, firstRoot, secondRoot, proof),
      };
    }

    return {
      mode,
      release,
      assessmentId: cached?.assessment.assessmentId,
      certificate: cached?.assessment.certificate,
      certificateDigest: cached?.assessment.certificateDigest,
      verification,
      latestInclusionProof,
      latestConsistencyProof,
      decisions,
    };
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  async recordDecision(request: RecordDecisionRequest): Promise<DecisionRecord> {
    const projectKey = this.demoProject(request.mode, request.projectKey);
    const justification = parseJustification(request.justification);
    const release = await this.getRelease(request.mode, projectKey, request.releaseId);
    const settings = await this.settings();
    if (request.mode === 'live') {
      const allowed = await this.deps.access.canRecordDecision(projectKey, settings.decisionPermission);
      if (!allowed) {
        throw forbidden(
          'You do not have permission to record release decisions in this project.',
          `Ask a project admin for the ${settings.decisionPermission === 'EDIT_ISSUES' ? 'Edit work items' : 'Administer projects'} permission.`,
        );
      }
    }
    // Decisions are always tied to recent evidence.
    const { assessment } = await this.assess(request.mode, projectKey, release.id, { maxAgeMinutes: DECISION_EVIDENCE_MAX_AGE_MINUTES });
    if (
      (request.expectedAssessmentId && request.expectedAssessmentId !== assessment.assessmentId) ||
      (request.expectedCertificateDigest && request.expectedCertificateDigest !== assessment.certificateDigest)
    ) {
      throw new AppError(
        'CONFLICT',
        'The release evidence changed after this decision form was opened.',
        'Review the refreshed assessment and confirm the decision again.',
      );
    }
    const status = assessment.readiness.status;
    const overridesRecommendation =
      (request.decision === 'GO' && (status === 'NO_GO' || status === 'NEEDS_INVESTIGATION')) ||
      (request.decision === 'NO_GO' && status === 'GO');
    const displayName = (await this.deps.access.resolveViewerName().catch(() => undefined)) ?? this.deps.viewer.displayName;
    return this.decisions.append({
      mode: request.mode,
      projectKey,
      releaseId: release.id,
      releaseName: release.name,
      decision: request.decision,
      justification,
      decidedAt: this.now().toISOString(),
      channel: request.channel,
      actor: { accountId: this.deps.viewer.accountId, displayName },
      assessment: summarizeAssessment(assessment),
      overridesRecommendation,
      certificateDigest: assessment.certificateDigest,
    });
  }

  /** Demo only: simulate a remediation step and immediately re-assess the affected release. */
  async applyDemoPatch(patchId: string): Promise<AssessmentResponse> {
    const patch = findDemoPatch(patchId);
    if (!patch) throw notFound(`Unknown demo remediation step: ${patchId}`);
    await this.demoState.applyPatch(patch.id);
    return this.assess('demo', DEMO_PROJECT_KEY, patch.releaseId, { force: true });
  }

  /** Demo only: clear simulated fixes, demo assessments and demo decisions. Live data is never touched. */
  async resetDemo(): Promise<DemoStateResponse> {
    await this.demoState.reset();
    await this.assessments.clearScope({ mode: 'demo' });
    await this.decisions.clearDemo();
    return { appliedPatches: [] };
  }

  async getSettings(): Promise<PublicSettings> {
    return this.publicSettings(await this.settings(), await this.policy());
  }

  async saveSettings(input: Record<string, unknown>): Promise<PublicSettings> {
    if (!(await this.deps.access.isSiteAdmin())) {
      throw forbidden('Only Jira administrators can change Shipworthy settings.');
    }
    const current = await this.settings();
    const currentPolicy = resolvePolicy(current.policy);
    const runbookLabel = typeof input.runbookLabel === 'string' ? input.runbookLabel.trim() : current.runbookLabel;
    if (!RUNBOOK_LABEL_PATTERN.test(runbookLabel)) {
      throw new ValidationError('Runbook label may contain letters, numbers, hyphens and underscores only', 'runbookLabel');
    }
    const decisionPermission = (input.decisionPermission ?? current.decisionPermission) as DecisionPermission;
    if (!DECISION_PERMISSIONS.includes(decisionPermission)) {
      throw new ValidationError('decisionPermission must be EDIT_ISSUES or ADMINISTER_PROJECTS', 'decisionPermission');
    }
    const num = (value: unknown, field: string, min: number, max: number): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined;
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n) || n < min || n > max) throw new ValidationError(`${field} must be between ${min} and ${max}`, field);
      return Math.round(n);
    };
    const conditionalGo = num(input.conditionalGo, 'conditionalGo', 1, 98);
    const noGo = num(input.noGo, 'noGo', 2, 100);
    let optionalCategories = current.policy?.evidence?.optionalCategories;
    if (input.optionalEvidence !== undefined) {
      const requested = input.optionalEvidence;
      if (!Array.isArray(requested) || requested.length > OPTIONAL_EVIDENCE_CATEGORIES.length) {
        throw new ValidationError('optionalEvidence must be a list of evidence sources', 'optionalEvidence');
      }
      const invalid = requested.filter((c) => typeof c !== 'string' || !(OPTIONAL_EVIDENCE_CATEGORIES as readonly string[]).includes(c));
      if (invalid.length > 0) {
        throw new ValidationError(`optionalEvidence may only contain: ${OPTIONAL_EVIDENCE_CATEGORIES.join(', ')}`, 'optionalEvidence');
      }
      optionalCategories = normalizeOptionalCategories(requested);
    }
    const effectiveConditionalGo = conditionalGo ?? currentPolicy.thresholds.conditionalGo;
    const effectiveNoGo = noGo ?? currentPolicy.thresholds.noGo;
    if (effectiveConditionalGo >= effectiveNoGo) {
      throw new ValidationError('The conditional threshold must be lower than the No-Go threshold', 'conditionalGo');
    }
    const policy: PolicyOverrides = {
      ...current.policy,
      thresholds: {
        ...current.policy?.thresholds,
        ...(conditionalGo !== undefined ? { conditionalGo } : {}),
        ...(noGo !== undefined ? { noGo } : {}),
      },
      documentation: { staleAfterDays: num(input.staleAfterDays, 'staleAfterDays', 7, 730) ?? current.policy?.documentation?.staleAfterDays },
      evidence: {
        minCoveragePercent: num(input.minCoveragePercent, 'minCoveragePercent', 0, 100) ?? current.policy?.evidence?.minCoveragePercent,
        minConfidenceForGo: num(input.minConfidenceForGo, 'minConfidenceForGo', 0, 100) ?? current.policy?.evidence?.minConfidenceForGo,
        ...(optionalCategories && optionalCategories.length > 0 ? { optionalCategories } : {}),
      },
    };
    const next: AppSettings = {
      ...current,
      runbookLabel,
      decisionPermission,
      policy,
      updatedAt: this.now().toISOString(),
      updatedBy: this.deps.viewer.accountId,
    };
    await this.settingsRepo.save(next);
    this.settingsCache = next;
    this.providers.delete('live');
    return this.publicSettings(next, resolvePolicy(next.policy));
  }

  private publicSettings(settings: AppSettings, policy: ScoringPolicy): PublicSettings {
    return {
      runbookLabel: settings.runbookLabel,
      decisionPermission: settings.decisionPermission,
      thresholds: policy.thresholds,
      staleAfterDays: policy.documentation.staleAfterDays,
      minCoveragePercent: policy.evidence.minCoveragePercent,
      minConfidenceForGo: policy.evidence.minConfidenceForGo,
      optionalEvidence: [...policy.evidence.optionalCategories],
    };
  }
}

import { toBlastRadiusPayload, toRunbookPayload } from '../core/agent-views';
import { STATUS_LABEL } from '../core/delta';
import { toReadinessBrief } from '../core/brief';
import { toAgentPayload } from '../core/report';
import { toApiError } from '../security/result';
import {
  parseBoolean,
  parseCertificateDigest,
  parseDecision,
  parseIssueKey,
  parseMode,
  parseAssessmentId,
  parseOptionalText,
  parseProjectKey,
  parseReferenceList,
  parseReleaseRef,
} from '../security/validation';
import type { ApiErrorBody, InvocationIdentity } from '../service/contracts';
import type { GatekeeperService } from '../service/gatekeeper-service';
import { round1 } from '../utils/text';

/**
 * Handlers for the `action` modules used by the Rovo agent and exposed as MCP
 * tools. Inputs are LLM-generated, so every value is validated; identity is
 * taken only from the Forge invocation context, never from inputs.
 */
export interface ActionContextLike {
  principal?: { accountId?: string };
  accountId?: string;
  cloudId?: string;
  siteUrl?: string;
}

interface PlatformContext {
  cloudId?: string;
  jira?: { projectKey?: unknown; issueKey?: unknown };
}

export type ActionPayload = Record<string, unknown> & { context?: PlatformContext };
export type ActionResult = Record<string, unknown> & { ok: boolean };
export type ActionHandler = (payload: ActionPayload | undefined, context: ActionContextLike | undefined) => Promise<ActionResult>;
export type ServiceFactory = (identity: InvocationIdentity) => GatekeeperService;

const REPORT_MAX_AGE_MINUTES = 15;

function failure(error: unknown): ActionResult {
  const body: ApiErrorBody = toApiError(error);
  return {
    ok: false,
    error: body,
    guidance: 'Tell the user what went wrong using the message and hint. Do not guess a risk score or verdict.',
  };
}

const isBlank = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

function projectFrom(payload: ActionPayload, mode: 'live' | 'demo'): string | undefined {
  if (mode === 'demo') return undefined;
  const explicit = payload.projectKey;
  if (!isBlank(explicit)) return parseProjectKey(explicit);
  const fromContext = payload.context?.jira?.projectKey;
  if (typeof fromContext === 'string' && fromContext) return parseProjectKey(fromContext);
  return parseProjectKey(undefined);
}

/** Models sometimes send an empty issueKey; fall back to the work item the user is viewing. */
function issueFrom(payload: ActionPayload): string {
  const explicit = payload.issueKey;
  if (!isBlank(explicit)) return parseIssueKey(explicit);
  const fromContext = payload.context?.jira?.issueKey;
  return parseIssueKey(typeof fromContext === 'string' ? fromContext : undefined);
}

export function createActionHandlers(factory: ServiceFactory): Record<string, ActionHandler> {
  const setup = (payload: ActionPayload | undefined, context: ActionContextLike | undefined) => {
    const p: ActionPayload = payload && typeof payload === 'object' ? payload : {};
    const identity: InvocationIdentity = {
      accountId: context?.principal?.accountId ?? context?.accountId,
      cloudId: context?.cloudId,
      siteUrl: context?.siteUrl,
    };
    const service = factory(identity);
    const mode = parseMode(p.dataSource, 'live');
    return { p, service, mode };
  };

  const run = (label: string, work: (payload: ActionPayload | undefined, context: ActionContextLike | undefined) => Promise<ActionResult>): ActionHandler => {
    return async (payload, context) => {
      try {
        return await work(payload, context);
      } catch (error) {
        const result = failure(error);
        const code = (result.error as ApiErrorBody).code;
        if (code === 'INTERNAL' || code === 'UPSTREAM') {
          console.error(`[release-gatekeeper] action ${label} failed`, error instanceof Error ? `${error.name}: ${error.message}` : 'non-error thrown');
        }
        return result;
      }
    };
  };

  return {
    'list_releases': run('list_releases', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const list = await service.listReleases(mode, projectFrom(p, mode), parseBoolean(p.includeReleased, false));
      return {
        ok: true,
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
        project: { key: list.projectKey, name: list.projectName },
        releases: list.releases.map((r) => ({
          id: r.release.id,
          name: r.release.name,
          releaseDate: r.release.releaseDate,
          released: r.release.released,
          lastAssessment: r.latest
            ? { riskScore: r.latest.score, verdict: STATUS_LABEL[r.latest.status], assessedAt: r.latest.assessedAt, stale: r.latest.stale }
            : null,
          latestDecision: r.latestDecision ?? null,
        })),
        guidance: 'Use a release id or name with the other Release Gatekeeper actions. lastAssessment is null when the release has never been assessed.',
      };
    }),

    'analyze_release_blast_radius': run('analyze_release_blast_radius', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.assess(mode, projectKey, release.id, { force: true, throttle: true });
      return { ok: true, ...toBlastRadiusPayload(result.assessment, await service.policy(), result.decisions) };
    }),

    'get_release_readiness_report': run('get_release_readiness_report', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.assess(mode, projectKey, release.id, { maxAgeMinutes: REPORT_MAX_AGE_MINUTES });
      const policy = await service.policy();
      return {
        ok: true,
        ...toAgentPayload(result.assessment, policy, { decisions: result.decisions, maxFindings: 15 }),
        shareableBrief: toReadinessBrief(result.assessment, policy, { decision: result.decisions[0] }),
        evidenceReused: result.fromCache,
        trend: result.history.slice(-6).map((h) => ({ assessedAt: h.assessedAt, riskScore: h.score, verdict: STATUS_LABEL[h.status] })),
        decisionHistory: result.decisions.slice(0, 5).map((d) => ({
          decision: d.decision,
          decidedAt: d.decidedAt,
          by: d.actor.displayName,
          justification: d.justification,
          riskScoreAtDecision: d.assessment.score,
          overridesRecommendation: d.overridesRecommendation,
        })),
      };
    }),

    'check_runbook_freshness': run('check_runbook_freshness', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.assess(mode, projectKey, release.id, { maxAgeMinutes: REPORT_MAX_AGE_MINUTES });
      const policy = await service.policy();
      return { ok: true, ...toRunbookPayload(result.assessment, policy.documentation.staleAfterDays, parseOptionalText(p.component, 'component')) };
    }),

    'simulate_release_fixes': run('simulate_release_fixes', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const fixes = parseReferenceList(p.fixes);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.simulateFixes(mode, projectKey, release.id, fixes, { maxAgeMinutes: REPORT_MAX_AGE_MINUTES });
      const outcome = (o: { score: number; riskLevel: string; status: keyof typeof STATUS_LABEL; remainingGates: number }) => ({
        riskScore: o.score,
        riskLevel: o.riskLevel,
        verdict: STATUS_LABEL[o.status],
        remainingBlockers: o.remainingGates,
      });
      return {
        ok: true,
        source: 'Release Gatekeeper deterministic engine',
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
        release: { id: result.release.id, name: result.release.name },
        assessedAt: result.assessedAt,
        current: outcome(result.current),
        projected: { ...outcome(result.projected), headline: result.projected.headline },
        resolvedFindings: result.resolved,
        unmatched: result.unmatched,
        guidance:
          'This is a projection, not a new assessment: evidence coverage is assumed unchanged. Report the projected numbers exactly. ' +
          'List unmatched references and suggest ids from the readiness report (blockers[].id, topRisks[].id or remediationPlan[].fixes).',
      };
    }),

    'record_release_decision': run('record_release_decision', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const record = await service.recordDecision({
        mode,
        projectKey: projectKey ?? '',
        releaseId: release.id,
        decision: parseDecision(p.decision),
        justification: typeof p.justification === 'string' ? p.justification : '',
        channel: 'agent-action',
        expectedAssessmentId: parseAssessmentId(p.expectedAssessmentId),
        expectedCertificateDigest: parseCertificateDigest(p.expectedCertificateDigest),
      });
      return {
        ok: true,
        recorded: {
          decision: record.decision,
          release: record.releaseName,
          decidedAt: record.decidedAt,
          by: record.actor.displayName ?? 'Current user',
          justification: record.justification,
          auditSequence: record.sequence,
          certificateDigest: record.certificateDigest,
          leafHash: record.leafHash,
          merkleRoot: record.merkleRoot,
        },
        assessmentAtDecision: {
          riskScore: record.assessment.score,
          verdict: STATUS_LABEL[record.assessment.status],
          confidencePercent: record.assessment.confidence,
        },
        overridesRecommendation: record.overridesRecommendation,
        note: record.overridesRecommendation
          ? `This decision overrides the engine recommendation (${STATUS_LABEL[record.assessment.status]}). The override is flagged in the audit trail.`
          : 'Decision recorded in the append-only audit trail.',
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
      };
    }),

    'get_issue_release_risk': run('get_issue_release_risk', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const issueKey = issueFrom(p);
      const result = await service.issueRisk(mode, issueKey, { assessIfMissing: true, maxAgeMinutes: REPORT_MAX_AGE_MINUTES });
      if (!result.view) {
        return {
          ok: true,
          issueKey,
          inRelease: result.releases.length > 0,
          message: result.releases.length === 0 ? `${issueKey} is not assigned to any release (fix version).` : 'The release has not been assessed yet.',
        };
      }
      const v = result.view;
      return {
        ok: true,
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
        issue: { key: v.issueKey, summary: v.issue?.summary, status: v.issue?.status },
        release: { id: v.release.id, name: v.release.name, verdict: STATUS_LABEL[v.releaseStatus], riskScore: v.releaseScore },
        analysedInAssessment: v.inAssessedScope,
        ...(v.inAssessedScope
          ? {
              riskContributionPoints: v.contribution,
              shareOfReleaseRiskPercent: v.shareOfReleaseRisk,
              rankAmongIssues: v.rank ? `${v.rank} of ${v.rankedIssueCount}` : 'contributes no scored risk',
            }
          : {
              riskContributionPoints: null,
              shareOfReleaseRiskPercent: null,
              rankAmongIssues: 'not analysed',
              note: v.scopeNote,
              guidance: 'This work item was not part of the assessed evidence. Say its own risk is unknown; never say it carries no risk.',
            }),
        risks: v.findings.map((f) => ({ title: f.title, severity: f.severity, points: round1(f.attributedPoints), nextStep: f.nextStep })),
        blockedBy: v.blockedBy.map((d) => ({ key: d.blockerKey, summary: d.blockerSummary, status: d.blockerStatus })),
        blocks: v.blocks.map((d) => ({ key: d.blockedKey })),
        components: v.components.map((c) => ({ name: c.name, health: c.health, owner: c.ownerName })),
        pullRequests: v.pullRequests.map((pr) => ({ title: pr.title, status: pr.status, url: pr.url })),
        otherReleases: result.releases.filter((r) => r.id !== v.release.id).map((r) => r.name),
      };
    }),

    'optimize_release_plan': run('optimize_release_plan', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.optimizePlan(mode, projectKey, release.id, { maxAgeMinutes: REPORT_MAX_AGE_MINUTES });
      return {
        ok: true,
        source: 'Release Gatekeeper deterministic engine',
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
        release: { id: result.release.id, name: result.release.name },
        assessmentId: result.assessmentId,
        assessedAt: result.assessedAt,
        current: {
          riskScore: result.current.score,
          riskLevel: result.current.riskLevel,
          verdict: STATUS_LABEL[result.current.status],
          remainingBlockers: result.current.remainingGates,
          riskInterval: [result.evidential.verifiedFloor, result.evidential.plausibleCeiling],
        },
        effortWeights: result.recourse.effortWeights,
        toGoWithConditions: result.recourse.toGoWithConditions,
        toGo: result.recourse.toGo,
        scopeTradeoffs: result.recourse.scopeTradeoffs.map((s) => ({
          ...s,
          remainingStatus: STATUS_LABEL[s.remainingStatus],
        })),
        guidance:
          'Present these exact Pareto recourse plans and Picard-closed Fix-vs-Descope trade-offs verbatim. ' +
          'State that plans are projections under today’s evidence coverage, and highlight preclusionReasons if a target is unreachable.',
      };
    }),

    'verify_audit_trail': run('verify_audit_trail', async (payload, context) => {
      const { p, service, mode } = setup(payload, context);
      const projectKey = projectFrom(p, mode);
      const release = await service.resolveReleaseRef(mode, projectKey, parseReleaseRef(p.release));
      const result = await service.verifyAudit(mode, projectKey, release.id);
      return {
        ok: true,
        source: 'Release Gatekeeper deterministic engine',
        dataSource: mode === 'demo' ? 'DEMO DATA (synthetic)' : 'Live data',
        release: { id: result.release.id, name: result.release.name },
        assessmentId: result.assessmentId,
        certificateDigest: result.certificateDigest,
        certificate: result.certificate,
        verification: result.verification,
        latestInclusionProof: result.latestInclusionProof,
        latestConsistencyProof: result.latestConsistencyProof,
        decisionCount: result.decisions.length,
        guidance:
          'Report the verification status, RFC 9162 Merkle root, C2SP checkpoint, and SLSA VSA certificate digest verbatim. ' +
          'Never hide violations, and include the trustModelNote when explaining audit guarantees.',
      };
    }),
  };
}

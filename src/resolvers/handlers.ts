import type { ApiResult, InvocationIdentity } from '../service/contracts';
import type { GatekeeperService } from '../service/gatekeeper-service';
import { toResult } from '../security/result';
import {
  asPayload,
  parseAssessmentId,
  parseBoolean,
  parseCertificateDigest,
  parseDecision,
  parseIssueKey,
  parseMode,
  parsePatchId,
  parseProjectKey,
  parseReleaseId,
} from '../security/validation';

/** The subset of the Forge resolver context the app relies on. All values come from Forge, not the browser. */
export interface ResolverContextLike {
  accountId?: string;
  cloudId?: string;
  siteUrl?: string;
  extension?: {
    type?: string;
    project?: { key?: string };
    issue?: { key?: string };
  };
}

export type ServiceFactory = (identity: InvocationIdentity) => GatekeeperService;
export type ResolverHandler = (payload: unknown, context: ResolverContextLike | undefined) => Promise<ApiResult<unknown>>;

const ISSUE_RISK_MAX_AGE_MINUTES = 240;

/**
 * Resolver functions for the Custom UI. The project and issue are taken from
 * the trusted Forge context whenever the module provides them; browser input
 * is validated and only used where the context has no value.
 */
export function createResolverHandlers(factory: ServiceFactory): Record<string, ResolverHandler> {
  const setup = (payload: unknown, context: ResolverContextLike | undefined) => {
    const p = asPayload(payload);
    const ctx = context ?? {};
    const service = factory({ accountId: ctx.accountId, cloudId: ctx.cloudId, siteUrl: ctx.siteUrl });
    const mode = parseMode(p.mode, 'live');
    const contextProject = ctx.extension?.project?.key;
    const projectKey =
      mode === 'demo'
        ? undefined
        : contextProject
          ? parseProjectKey(contextProject)
          : p.projectKey !== undefined
            ? parseProjectKey(p.projectKey)
            : undefined;
    return { p, ctx, service, mode, projectKey };
  };

  return {
    bootstrap: (payload, context) =>
      toResult(async () => {
        const { ctx, service, mode, projectKey } = setup(payload, context);
        const issueKey = ctx.extension?.issue?.key ? parseIssueKey(ctx.extension.issue.key) : undefined;
        return service.bootstrap({ mode, projectKey, issueKey });
      }, 'bootstrap'),

    listReleases: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        return service.listReleases(mode, projectKey, parseBoolean(p.includeReleased, false));
      }, 'listReleases'),

    getAssessment: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        return (await service.cachedAssessment(mode, projectKey, parseReleaseId(p.releaseId, mode))) ?? null;
      }, 'getAssessment'),

    assessRelease: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        const force = parseBoolean(p.force, false);
        return service.assess(mode, projectKey, parseReleaseId(p.releaseId, mode), { force, throttle: force });
      }, 'assessRelease'),

    getIssueRisk: (payload, context) =>
      toResult(async () => {
        const { p, ctx, service, mode } = setup(payload, context);
        const issueKey = mode === 'live' && ctx.extension?.issue?.key ? parseIssueKey(ctx.extension.issue.key) : parseIssueKey(p.issueKey);
        return service.issueRisk(mode, issueKey, {
          releaseId: p.releaseId !== undefined ? parseReleaseId(p.releaseId, mode) : undefined,
          assessIfMissing: parseBoolean(p.assessIfMissing, true),
          maxAgeMinutes: ISSUE_RISK_MAX_AGE_MINUTES,
          force: parseBoolean(p.refresh, false),
        });
      }, 'getIssueRisk'),

    listDecisions: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        return service.listDecisions(mode, projectKey, parseReleaseId(p.releaseId, mode));
      }, 'listDecisions'),


    recordDecision: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        return service.recordDecision({
          mode,
          projectKey: projectKey ?? '',
          releaseId: parseReleaseId(p.releaseId, mode),
          decision: parseDecision(p.decision),
          justification: typeof p.justification === 'string' ? p.justification : '',
          channel: 'jira-ui',
          expectedAssessmentId: parseAssessmentId(p.expectedAssessmentId),
          expectedCertificateDigest: parseCertificateDigest(p.expectedCertificateDigest),
        });
      }, 'recordDecision'),

    verifyAudit: (payload, context) =>
      toResult(async () => {
        const { p, service, mode, projectKey } = setup(payload, context);
        return service.verifyAudit(mode, projectKey, parseReleaseId(p.releaseId, mode));
      }, 'verifyAudit'),

    applyDemoPatch: (payload, context) =>
      toResult(async () => {
        const { p, service } = setup(payload, context);
        return service.applyDemoPatch(parsePatchId(p.patchId));
      }, 'applyDemoPatch'),

    resetDemo: (payload, context) =>
      toResult(async () => {
        const { service } = setup(payload, context);
        return service.resetDemo();
      }, 'resetDemo'),

    getSettings: (payload, context) =>
      toResult(async () => {
        const { service } = setup(payload, context);
        return service.getSettings();
      }, 'getSettings'),

    saveSettings: (payload, context) =>
      toResult(async () => {
        const { p, service } = setup(payload, context);
        return service.saveSettings(p);
      }, 'saveSettings'),
  };
}

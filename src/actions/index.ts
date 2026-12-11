import { __getRuntime } from '@forge/api';
import { createForgeService } from '../runtime/forge';
import { createActionHandlers, type ActionContextLike, type ActionPayload } from './handlers';

/** Action invocations (Rovo and MCP) are stopped by Forge after 55 seconds. */
const ACTION_TIME_BUDGET_MS = 45_000;

const handlers = createActionHandlers((identity) => createForgeService(identity, { timeBudgetMs: ACTION_TIME_BUDGET_MS }));

/** The invoking user, preferring the documented function context and falling back to the runtime identity. */
function withIdentity(context: ActionContextLike | undefined): ActionContextLike {
  if (context?.principal?.accountId || context?.accountId) return context;
  let aaid: string | undefined;
  try {
    aaid = __getRuntime().aaid;
  } catch {
    aaid = undefined;
  }
  return { ...context, accountId: aaid };
}

function bind(key: string) {
  const handle = handlers[key];
  if (!handle) throw new Error(`Unknown action ${key}`);
  return (payload: ActionPayload | undefined, context: ActionContextLike | undefined) => handle(payload, withIdentity(context));
}

export const listReleases = bind('list_releases');
export const analyzeReleaseBlastRadius = bind('analyze_release_blast_radius');
export const getReleaseReadinessReport = bind('get_release_readiness_report');
export const checkRunbookFreshness = bind('check_runbook_freshness');
export const recordReleaseDecision = bind('record_release_decision');
export const getIssueReleaseRisk = bind('get_issue_release_risk');
export const simulateReleaseFixes = bind('simulate_release_fixes');
export const optimizeReleasePlan = bind('optimize_release_plan');
export const verifyAuditTrailAction = bind('verify_audit_trail');

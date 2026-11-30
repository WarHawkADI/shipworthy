import { __getRuntime } from '@forge/api';
import { createForgeService } from '../runtime/forge';
import { createActionHandlers, type ActionContextLike, type ActionPayload } from './handlers';

const handlers = createActionHandlers(createForgeService);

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

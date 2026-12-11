import { invoke } from '@forge/bridge';
import type {
  ApiResult,
  AssessmentResponse,
  AuditTrailVerificationResponse,
  BootstrapResponse,
  DataSourceMode,
  DecisionRecord,
  DemoStateResponse,
  IssueRiskResponse,
  PublicSettings,
  ReleaseDecisionValue,
  ReleaseListResponse,
} from '../types';

export class ApiCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'ApiCallError';
  }
}

function isApiResult<T>(value: unknown): value is ApiResult<T> {
  return typeof value === 'object' && value !== null && 'ok' in value;
}

async function call<T>(key: string, payload: Record<string, unknown> = {}): Promise<T> {
  let response: unknown;
  try {
    response = await invoke(key, payload);
  } catch {
    throw new ApiCallError('NETWORK', 'Could not reach the Release Gatekeeper backend.', 'Check your connection and retry.');
  }
  const body = isApiResult<T>(response) ? response : isApiResult<T>((response as { body?: unknown })?.body) ? (response as { body: ApiResult<T> }).body : undefined;
  if (!body) throw new ApiCallError('INTERNAL', 'Unexpected response from the Release Gatekeeper backend.');
  if (!body.ok) throw new ApiCallError(body.error.code, body.error.message, body.error.hint);
  return body.data;
}

export const api = {
  bootstrap: (mode: DataSourceMode) => call<BootstrapResponse>('bootstrap', { mode }),
  listReleases: (mode: DataSourceMode, includeReleased: boolean) =>
    call<ReleaseListResponse>('listReleases', { mode, includeReleased }),
  getAssessment: (mode: DataSourceMode, releaseId: string) =>
    call<AssessmentResponse | null>('getAssessment', { mode, releaseId }),
  assessRelease: (mode: DataSourceMode, releaseId: string, force: boolean) =>
    call<AssessmentResponse>('assessRelease', { mode, releaseId, force }),
  getIssueRisk: (mode: DataSourceMode, options: { issueKey?: string; releaseId?: string; refresh?: boolean }) =>
    call<IssueRiskResponse>('getIssueRisk', { mode, ...options }),
  listDecisions: (mode: DataSourceMode, releaseId: string) => call<DecisionRecord[]>('listDecisions', { mode, releaseId }),
  recordDecision: (
    mode: DataSourceMode,
    releaseId: string,
    decision: ReleaseDecisionValue,
    justification: string,
    expectedAssessmentId: string,
    expectedCertificateDigest?: string,
  ) =>
    call<DecisionRecord>('recordDecision', {
      mode,
      releaseId,
      decision,
      justification,
      expectedAssessmentId,
      ...(expectedCertificateDigest ? { expectedCertificateDigest } : {}),
    }),
  verifyAudit: (mode: DataSourceMode, releaseId: string) =>
    call<AuditTrailVerificationResponse>('verifyAudit', { mode, releaseId }),
  applyDemoPatch: (patchId: string) => call<AssessmentResponse>('applyDemoPatch', { patchId }),
  resetDemo: () => call<DemoStateResponse>('resetDemo'),
  saveSettings: (input: Record<string, unknown>) => call<PublicSettings>('saveSettings', input),
};

export type Api = typeof api;

import { IntegrationError } from '../integrations/http';
import type { ApiErrorBody, ApiResult } from '../service/contracts';
import { isConsentError } from '../utils/safety';
import { AppError } from './errors';
import { ValidationError } from './validation';

/** Map any thrown error to a safe, user-presentable error body. */
export function toApiError(error: unknown): ApiErrorBody {
  if (error instanceof ValidationError) return { code: 'VALIDATION', message: error.message };
  if (error instanceof AppError) return { code: error.code, message: error.message, hint: error.hint };
  if (isConsentError(error)) {
    return {
      code: 'CONSENT_REQUIRED',
      message: 'Release Gatekeeper needs your permission to read data on your behalf.',
      hint: 'Open Release Gatekeeper from a Jira project once and choose "Allow access", then try again.',
    };
  }
  if (error instanceof IntegrationError) {
    if (error.isAuthorization) {
      return { code: 'FORBIDDEN', message: 'You do not have access to this data in Jira.', hint: 'Check your project permissions.' };
    }
    if (error.isNotFound) return { code: 'NOT_FOUND', message: 'The requested project, release or work item was not found.' };
    if (error.status === 429) {
      return { code: 'UPSTREAM', message: 'Atlassian rate limits were reached. Please retry in a minute.' };
    }
    return { code: 'UPSTREAM', message: `A connected service failed: ${error.message}` };
  }
  return { code: 'INTERNAL', message: 'Something went wrong while processing the request. Please retry.' };
}

export async function toResult<T>(work: () => Promise<T>, label: string): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    const body = toApiError(error);
    if (body.code === 'INTERNAL' || body.code === 'UPSTREAM') {
      // Logged for operators via `forge logs`; never returned to the caller.
      console.error(`[release-gatekeeper] ${label} failed`, error instanceof Error ? `${error.name}: ${error.message}` : 'non-error thrown');
    }
    return { ok: false, error: body };
  }
}

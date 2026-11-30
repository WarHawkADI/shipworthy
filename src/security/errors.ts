/**
 * Errors surfaced to callers (UI, Rovo, MCP). Messages are safe to show and
 * never include stack traces, tokens or raw upstream responses.
 */
export type AppErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONSENT_REQUIRED'
  | 'UPSTREAM'
  | 'CONFLICT'
  | 'UNAVAILABLE'
  | 'TOO_LARGE'
  | 'INTERNAL';

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message: string, hint?: string): AppError => new AppError('NOT_FOUND', message, hint);
export const forbidden = (message: string, hint?: string): AppError => new AppError('FORBIDDEN', message, hint);

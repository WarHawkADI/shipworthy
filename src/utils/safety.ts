/** Accept only absolute http(s) URLs so untrusted links can never become script URLs in the UI. */
export function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/** Detects the Forge error thrown when a user has not yet granted the app access to act on their behalf. */
export function isConsentError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'NeedsAuthenticationError' || error.constructor?.name === 'NeedsAuthenticationError';
}

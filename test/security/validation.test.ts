import { describe, expect, it } from 'vitest';
import {
  parseDecision,
  parseIssueKey,
  parseJustification,
  parseMode,
  parseProjectKey,
  parseReleaseId,
  parseReleaseRef,
  sanitizeText,
  ValidationError,
} from '../../src/security/validation';
import { safeHttpUrl } from '../../src/utils/safety';
import { toApiError } from '../../src/security/result';
import { IntegrationError } from '../../src/integrations/http';

describe('input validation', () => {
  it('accepts valid Jira identifiers and normalises case', () => {
    expect(parseProjectKey('pay')).toBe('PAY');
    expect(parseIssueKey('pay-201')).toBe('PAY-201');
    expect(parseReleaseId('10001', 'live')).toBe('10001');
    expect(parseReleaseId('demo-2.4.0', 'demo')).toBe('demo-2.4.0');
  });

  it.each([
    () => parseProjectKey('1ABC'),
    () => parseProjectKey('A B'),
    () => parseIssueKey('PAY-0'),
    () => parseIssueKey('PAY-1 OR 1=1'),
    () => parseReleaseId('demo-2.4.0', 'live'),
    () => parseReleaseId('10001', 'demo'),
    () => parseMode('prod'),
    () => parseDecision('yes'),
    () => parseJustification('short'),
    () => parseJustification('x'.repeat(2001)),
    () => parseReleaseRef(''),
  ])('rejects invalid input %#', (fn) => {
    expect(fn).toThrow(ValidationError);
  });

  it('accepts natural decision spellings from agents', () => {
    expect(parseDecision('go')).toBe('GO');
    expect(parseDecision('No-Go')).toBe('NO_GO');
    expect(parseDecision('no go')).toBe('NO_GO');
  });

  it('strips control characters from free text', () => {
    expect(sanitizeText('ok\u0000 then\u0007 done\n')).toBe('ok then done');
  });
});

describe('output safety', () => {
  it('only allows http(s) links from external data', () => {
    expect(safeHttpUrl('https://bitbucket.org/acme/repo/pull-requests/1')).toBe('https://bitbucket.org/acme/repo/pull-requests/1');
    expect(safeHttpUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeHttpUrl('data:text/html,<script>')).toBeUndefined();
    expect(safeHttpUrl(42)).toBeUndefined();
  });

  it('maps upstream failures to safe messages', () => {
    expect(toApiError(new IntegrationError('x', 'jira', 403)).code).toBe('FORBIDDEN');
    expect(toApiError(new IntegrationError('x', 'jira', 429)).message).toContain('rate limits');
    const consent = Object.assign(new Error('needs auth'), { name: 'NeedsAuthenticationError' });
    expect(toApiError(consent).code).toBe('CONSENT_REQUIRED');
    expect(toApiError(new TypeError('secret stack')).message).not.toContain('secret');
  });
});

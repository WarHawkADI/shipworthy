import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assessRelease } from '../../../src/core/assessment';
import { healthyContext, NOW, pullRequest } from '../../../test/fixtures/context';
import { RemediationTab } from './views/release/RemediationTab';

vi.mock('@forge/bridge', () => import('./preview/bridge-mock'));

afterEach(() => cleanup());

describe('review repro A', () => {
  it('PathSummary on a Go-with-conditions release whose Go is beyond the projected steps', () => {
    const prs = Array.from({ length: 35 }, (_, i) => pullRequest(String(i + 1), { status: 'OPEN' }));
    const a = assessRelease(healthyContext({ pullRequests: prs }), { now: NOW });
    console.log('status', a.readiness.status, 'score', a.score, 'recs', a.recommendations.length);
    console.log('projections', a.recommendations.map((r) => r.projectedAfter?.status ?? '-').join(','));
    render(<RemediationTab assessment={a} mode="demo" />);
    const path = screen.getByRole('region', { name: 'Path to Go' });
    console.log('PathSummary text:', path.textContent);
    expect(path).toHaveTextContent(/Complete step 1 to reach Go with conditions/);
  });
});

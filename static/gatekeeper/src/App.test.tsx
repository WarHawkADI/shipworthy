import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke, resetPreviewState } from './preview/bridge-mock';
import { App } from './App';
import { IssueRisk } from './views/IssueRisk';
import { RemediationTab } from './views/release/RemediationTab';
import { EvidenceTab } from './views/release/EvidenceTab';
import { api } from './lib/api';
import { parsePath } from './hooks/useNavigation';
import { useAsync } from './hooks/useAsync';
import { assessRelease } from '../../../src/core/assessment';
import { DEFAULT_POLICY, resolvePolicy } from '../../../src/core/policy';
import { coverageAll, healthyContext, NOW, pullRequest, vulnerability } from '../../../test/fixtures/context';

vi.mock('@forge/bridge', () => import('./preview/bridge-mock'));

beforeEach(() => {
  resetPreviewState();
  window.localStorage.clear();
  window.location.hash = '';
});

afterEach(() => cleanup());

/** WCAG 2.1 AA checks with axe-core. Colour contrast needs real layout, which jsdom does not provide. */
async function accessibilityViolations(): Promise<string[]> {
  const results = await axe.run(document.body, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`);
}

async function openDemoDashboard() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole('button', { name: 'Demo workspace' }));
  await screen.findByText('v2.4.0');
  return user;
}

describe('Shipworthy UI', () => {
  it('shows a clear error state when live data is unavailable and offers the demo workspace', async () => {
    render(<App />);
    expect(await screen.findByText('Live data is not available in this environment.')).toBeInTheDocument();
    expect(screen.getByText('Not available here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Demo workspace' })).toBeInTheDocument();
  });

  it('does not retain demo bootstrap data after switching to unavailable live data', async () => {
    const user = await openDemoDashboard();
    expect(screen.getByText('Payments Platform (demo) · Evidence-based Go/No-Go for every release')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Live data' }));
    expect(await screen.findByText('Live data is not available in this environment.')).toBeInTheDocument();
    expect(screen.queryByText('Payments Platform (demo) · Evidence-based Go/No-Go for every release')).not.toBeInTheDocument();
  });

  it('shows a loading state before data arrives', () => {
    render(<App />);
    expect(screen.getByRole('status', { name: /Starting Shipworthy|Loading/ })).toBeInTheDocument();
  });

  it('assesses the demo releases from the dashboard', async () => {
    const user = await openDemoDashboard();
    expect(screen.getByText(/Demo workspace/, { selector: 'strong' })).toBeInTheDocument();
    const [assessAll] = screen.getAllByRole('button', { name: /Assess 2 releases/ });
    await user.click(assessAll!);
    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(table).getByText('No-Go')).toBeInTheDocument());
    expect(within(table).getByText('Go')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^No-Go\s*1$/ })).toBeInTheDocument();
  });

  it('shows an empty state when filters match nothing', async () => {
    const user = await openDemoDashboard();
    await user.type(screen.getByPlaceholderText('Search releases'), 'zzz');
    expect(await screen.findByText('No releases match your filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('v2.4.0')).toBeInTheDocument();
  });

  it('the Ready card lists releases that are Go or Go with conditions, matching its count', async () => {
    for (const patchId of ['v240-resolve-pay-231', 'v240-resolve-plat-88', 'v240-patch-cve']) await invoke('applyDemoPatch', { patchId });
    await invoke('assessRelease', { mode: 'demo', releaseId: 'demo-2.5.0' });
    const user = await openDemoDashboard();
    const ready = screen.getByRole('button', { name: /^Ready \(Go\)\s*2$/ });
    await user.click(ready);
    const table = screen.getByRole('table');
    expect(within(table).getByText('v2.4.0')).toBeInTheDocument();
    expect(within(table).getByText('v2.5.0')).toBeInTheDocument();
    expect(within(table).getByText('Go with conditions')).toBeInTheDocument();
  });

  it('explains a risky release and demonstrates remediation with a score delta', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    expect(await screen.findByRole('heading', { name: 'No-Go: 3 release-blocking risks must be resolved first' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Risk score 91 out of 100, Critical' })).toBeInTheDocument();
    const blockers = screen.getByRole('region', { name: 'Confirmed blockers' });
    expect(within(blockers).getAllByText('What we found')).toHaveLength(3);
    expect(within(blockers).getAllByText('Why it matters')).toHaveLength(3);
    expect(within(blockers).getAllByText('Next step')).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Simulate: resolve PAY-231' }));
    expect(await screen.findByText(/risk 91 → 75/)).toBeInTheDocument();
    expect(screen.getByText(/Resolved: PAY-231 is blocking 1 issue in this release/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Risk score 75 out of 100, High' })).toBeInTheDocument();
  });

  it('records decisions in the audit trail and requires acknowledging an override', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: /Decisions/ }));

    await user.click(screen.getByRole('radio', { name: /Go Approve deployment/ }));
    await user.type(screen.getByRole('textbox', { name: /Justification/ }), 'Emergency hotfix approved by the CTO.');
    const record = screen.getByRole('button', { name: 'Record Go' });
    expect(record).toBeDisabled();
    expect(screen.getByText(/overrides the engine recommendation/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /flagged in the audit trail/ }));
    expect(record).toBeEnabled();
    await user.click(record);

    const trail = await screen.findByRole('region', { name: 'Decision history' });
    await waitFor(() => expect(within(trail).getByText('Override')).toBeInTheDocument());
    expect(within(trail).getByText('Emergency hotfix approved by the CTO.')).toBeInTheDocument();
    expect(within(trail).getByText(/Alex Release-Manager/)).toBeInTheDocument();
    expect(screen.getByText(/Recorded/)).toBeInTheDocument();
    expect(within(trail).getByText(/RFC 9162 Merkle transparency log verified/)).toBeInTheDocument();
    expect(within(trail).getByText('Merkle chained')).toBeInTheDocument();
  });

  it('shows graph intelligence, Pareto Fix-vs-Descope trade-offs, Owen-Shapley attribution and Subjective Logic bounds', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    expect(screen.getByText('[91–91]')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Blast radius' }));
    const graphCard = screen.getByRole('region', { name: 'Graph intelligence' });
    expect(graphCard).toHaveTextContent(/Graph intelligence & socio-technical signals/);
    expect(graphCard).toHaveTextContent(/DAG verified \(0 cycles\)/);
    expect(graphCard).toHaveTextContent(/PLAT-88 → PAY-202/);

    await user.click(screen.getByRole('tab', { name: /Remediation plan/ }));
    const optimizer = screen.getByRole('region', { name: 'Optimal recourse and scope trade-offs' });
    expect(optimizer).toHaveTextContent(/CXp minimal/);
    expect(optimizer).toHaveTextContent(/Fix vs Descope Pareto frontier/);
    expect(optimizer).toHaveTextContent('10/12');
    await user.click(within(optimizer).getAllByRole('button', { name: 'Load into what-if' })[0]!);
    expect(await screen.findByRole('region', { name: 'What-if result' })).toHaveTextContent(/Risk 91 → 23/);

    await user.click(screen.getByRole('tab', { name: 'Score breakdown' }));
    expect(screen.getByRole('region', { name: 'Sound evidential risk interval' })).toHaveTextContent(/CERTAIN BLOCK/);
    const shapley = screen.getByRole('region', { name: 'Cooperative game-theoretic attribution' });
    expect(shapley).toHaveTextContent(/Exact BigInt DP/);
    expect(within(shapley).getByText('PAY-201')).toBeInTheDocument();
  });

  it('does not record a decision against evidence that changed while the form was open', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: /Decisions/ }));
    await user.click(screen.getByRole('radio', { name: /No-Go Hold the release/ }));
    await user.type(screen.getByRole('textbox', { name: /Justification/ }), 'Hold until every release blocker is cleared.');

    await invoke('applyDemoPatch', { patchId: 'v240-patch-cve' });
    await user.click(screen.getByRole('button', { name: 'Record No-Go' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/evidence changed before this decision was saved/i);
    expect(await screen.findByRole('img', { name: 'Risk score 63 out of 100, High' })).toBeInTheDocument();
    const trail = screen.getByRole('region', { name: 'Decision history' });
    expect(within(trail).getByText('No decisions have been recorded for this release yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Record No-Go' }));
    await waitFor(() => expect(within(trail).getByText('Hold until every release blocker is cleared.')).toBeInTheDocument());
  });

  it('shows the score breakdown with weights, caps and reproducibility details', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: 'Score breakdown' }));
    expect(screen.getByRole('heading', { name: 'How this score was calculated' })).toBeInTheDocument();
    expect(screen.getAllByText('capped').length).toBeGreaterThan(0);
    expect(screen.getByText(/evidence digest/)).toBeInTheDocument();
  });

  it('shows the path to Go and a live what-if computed by the engine', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: /Remediation plan/ }));

    const path = screen.getByRole('region', { name: 'Path to Go' });
    expect(path).toHaveTextContent(/Complete steps 1–3 to reach Go with conditions \(projected risk 23\), and steps 1–5 to reach Go/);
    expect(path).toHaveTextContent(/Projection only — not a new release assessment/);
    expect(screen.getByText(/After step 3, the release is projected to be/)).toBeInTheDocument();

    await user.click(within(path).getByRole('button', { name: 'Select steps 1–3' }));
    const whatIf = await screen.findByRole('region', { name: 'What-if result' });
    await waitFor(() => expect(whatIf).toHaveTextContent(/Risk 91 → 23/));
    expect(within(whatIf).getByText('Go with conditions')).toBeInTheDocument();
    expect(whatIf).toHaveTextContent('No release blockers left');
    expect(whatIf).toHaveTextContent(/Projection only, using today's evidence coverage and confidence/);

    await user.click(within(whatIf).getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'What-if result' })).not.toBeInTheDocument();
  });

  it('projects with the policy the server used after an admin changes the thresholds', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('button', { name: 'All releases' }));

    await user.click(await screen.findByRole('button', { name: 'How scoring works' }));
    const settings = screen.getByRole('region', { name: 'Settings' });
    await user.clear(within(settings).getByLabelText('No-Go threshold (score)'));
    await user.type(within(settings).getByLabelText('No-Go threshold (score)'), '20');
    await user.clear(within(settings).getByLabelText('Go-with-conditions threshold (score)'));
    await user.type(within(settings).getByLabelText('Go-with-conditions threshold (score)'), '10');
    await user.click(within(settings).getByRole('button', { name: 'Save settings' }));
    expect(await within(settings).findByRole('status')).toHaveTextContent('Saved');
    await waitFor(() => expect(screen.getByText(/or score ≥ 20\./)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /Back|All releases/ }));
    await user.click(await screen.findByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: /Remediation plan/ }));
    const path = screen.getByRole('region', { name: 'Path to Go' });
    expect(path).toHaveTextContent(/Complete steps 1–4 to reach Go with conditions \(projected risk 13\), and steps 1–5 to reach Go/);
    await user.click(screen.getByRole('checkbox', { name: /Include step 3 in the what-if/ }));
    await user.click(screen.getByRole('checkbox', { name: /Include step 2 in the what-if/ }));
    await user.click(screen.getByRole('checkbox', { name: /Include step 1 in the what-if/ }));
    const whatIf = screen.getByRole('region', { name: 'What-if result' });
    expect(whatIf).toHaveTextContent(/Risk 91 → 23/);
    expect(within(whatIf).getAllByText('No-Go')).toHaveLength(2);
  });

  it('lets an admin mark evidence sources as optional and labels them on the evidence tab', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'How scoring works' }));
    const settings = screen.getByRole('region', { name: 'Settings' });
    const sources = within(settings).getByRole('group', { name: 'Optional evidence sources' });
    expect(within(sources).queryByRole('checkbox', { name: /work items/i })).toBeNull();
    await user.click(within(sources).getByRole('checkbox', { name: 'Vulnerabilities' }));
    await user.click(within(sources).getByRole('checkbox', { name: 'Builds' }));
    await user.click(within(settings).getByRole('button', { name: 'Save settings' }));
    expect(await within(settings).findByRole('status')).toHaveTextContent('Saved');
    expect(await invoke('getSettings')).toMatchObject({ ok: true, data: { optionalEvidence: ['builds', 'vulnerabilities'] } });
    cleanup();

    const policy = resolvePolicy({ evidence: { optionalCategories: ['builds', 'vulnerabilities'] } });
    const context = healthyContext({
      builds: [],
      vulnerabilities: [],
      coverage: coverageAll('complete', { builds: 'not_configured', vulnerabilities: 'error' }),
    });
    render(<EvidenceTab assessment={assessRelease(context, { now: NOW, policy })} />);
    expect(screen.getAllByText('Optional')).toHaveLength(2);
    // Only the unconfigured source is waived; the failed one still counts against confidence.
    expect(screen.getAllByText(/Your policy marks this source as optional, so this gap does not lower/)).toHaveLength(1);
  });

  it('copies a Markdown readiness brief, and shows the current brief for manual copying when the clipboard is blocked', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });

    await user.click(screen.getByRole('button', { name: 'Copy brief' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    const brief = await navigator.clipboard.readText();
    expect(brief).toContain('**Release readiness: v2.4.0 (PAY) is No-Go**');
    expect(brief).toContain('**Path to Go:** Steps 1–3 reach Go with conditions (projected risk 23); steps 1–5 reach Go (projected risk 5).');

    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Write permission denied', 'NotAllowedError'));
    await user.click(screen.getByRole('button', { name: 'Copied' }));
    const manual = await screen.findByRole('textbox', { name: 'Readiness brief in Markdown' });
    expect(manual).toHaveValue(brief);
    await waitFor(() => expect(manual).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Copy brief' }));
    await waitFor(() => expect(manual).toHaveFocus());

    await user.click(screen.getByRole('tab', { name: /Decisions/ }));
    await user.click(screen.getByRole('radio', { name: /No-Go Hold the release/ }));
    await user.type(screen.getByRole('textbox', { name: /Justification/ }), 'Critical CVE still open.');
    await user.click(screen.getByRole('button', { name: 'Record No-Go' }));
    await waitFor(() =>
      expect((manual as HTMLTextAreaElement).value).toContain(
        "**Latest decision:** No-Go by Alex Release-Manager on",
      ),
    );
    expect((manual as HTMLTextAreaElement).value).toContain('The engine said No-Go (risk 91) on this assessment.');
    expect((manual as HTMLTextAreaElement).value).toContain('> Critical CVE still open.');
    writeText.mockRestore();
  });

  it('draws the blast radius map with keyboard-accessible work items and blockers', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: 'Blast radius' }));

    const map = screen.getByRole('group', { name: 'Blast radius map of v2.4.0' });
    expect(screen.getByText(/open blockers reach in from outside the release/)).toBeInTheDocument();
    expect(within(map).getByRole('button', { name: /^Open blocker PAY-231: .* blocks PAY-201$/ })).toBeInTheDocument();
    const node = within(map).getByRole('button', { name: /^PAY-201: Instant refunds API endpoint .*33\.1 risk points.*blocked/ });
    node.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Release risk · PAY-201' })).toBeInTheDocument();
  });

  it('provides the blast radius relationships as an accessible text view', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    await user.click(screen.getByRole('tab', { name: 'Blast radius' }));
    await user.click(screen.getByText('Explore this blast radius as a text list'));

    const details = screen.getByRole('region', { name: 'Blast radius text details' });
    expect(within(details).getByText(/health unhealthy/)).toBeInTheDocument();
    expect(within(details).getByText('PAY-231 blocks PAY-201.')).toBeInTheDocument();
    expect(within(details).getByRole('button', { name: /^Open PAY-201:/ })).toBeInTheDocument();
    expect(await accessibilityViolations()).toEqual([]);
  });

  it('has no automatically detectable accessibility violations on the main views', async () => {
    const user = await openDemoDashboard();
    expect(await accessibilityViolations()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    expect(await accessibilityViolations()).toEqual([]);

    await user.click(screen.getByRole('tab', { name: 'Blast radius' }));
    expect(await accessibilityViolations()).toEqual([]);

    await user.click(screen.getByRole('tab', { name: /Remediation plan/ }));
    await user.click(screen.getByRole('button', { name: 'Select steps 1–3' }));
    await screen.findByRole('region', { name: 'What-if result' });
    expect(await accessibilityViolations()).toEqual([]);

    await user.click(screen.getByRole('tab', { name: 'Score breakdown' }));
    expect(await accessibilityViolations()).toEqual([]);
  }, 20_000);

  it('has no automatically detectable accessibility violations in the issue panel and the scoring explainer', async () => {
    // The issue panel shell (IssuePanelApp) wraps the view in the same <main> landmark.
    const panel = render(
      <main className="rg-app rg-app--panel">
        <IssueRisk mode="demo" issueKey="PAY-201" embedded />
      </main>,
    );
    await screen.findByText('+33.1 pts');
    expect(await accessibilityViolations()).toEqual([]);
    panel.unmount();

    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: /How scoring works/ }));
    await screen.findByRole('heading', { name: 'How Shipworthy decides' });
    expect(await accessibilityViolations()).toEqual([]);
  }, 20_000);

  it('returns from a work item to the release it was opened from', async () => {
    const user = await openDemoDashboard();
    await user.click(screen.getByRole('button', { name: 'Investigate v2.4.0' }));
    await screen.findByRole('heading', { name: /No-Go:/ });
    const blockers = screen.getByRole('region', { name: 'Confirmed blockers' });
    await user.click(within(blockers).getAllByRole('button', { name: 'PAY-201' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Release risk · PAY-201' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'v2.4.0', level: 1 })).toBeInTheDocument();
  });

  it('renders the issue-level risk view for a work item', async () => {
    render(<IssueRisk mode="demo" issueKey="PAY-201" embedded />);
    expect(await screen.findByText('+33.1 pts')).toBeInTheDocument();
    expect(screen.getByText(/36% of release risk · rank 1 of 9 work items/)).toBeInTheDocument();
    expect(screen.getAllByText('Blocked by').length).toBeGreaterThan(0);
    expect(screen.getByText('refunds-api')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Engineering context' })).toBeInTheDocument();
  });

  it('does not show the previous work item while a new issue risk is loading', async () => {
    const first = await api.getIssueRisk('demo', { issueKey: 'PAY-201' });
    const second = await api.getIssueRisk('demo', { issueKey: 'PAY-202' });
    let resolveSecond: ((value: typeof second) => void) | undefined;
    const pending = new Promise<typeof second>((resolve) => {
      resolveSecond = resolve;
    });
    const request = vi.spyOn(api, 'getIssueRisk').mockResolvedValueOnce(first).mockImplementationOnce(() => pending);
    const view = render(<IssueRisk mode="demo" issueKey="PAY-201" embedded />);
    expect(await screen.findByText('+33.1 pts')).toBeInTheDocument();

    view.rerender(<IssueRisk mode="demo" issueKey="PAY-202" embedded />);
    expect(screen.queryByText('+33.1 pts')).not.toBeInTheDocument();
    expect(screen.getByText("Assessing this work item's release…")).toBeInTheDocument();

    resolveSecond?.(second);
    expect(await screen.findByText(/PAY-202: Refund ledger reconciliation job/)).toBeInTheDocument();
    request.mockRestore();
  });

  it('ignores a completed refresh from the previous work item', async () => {
    const first = await api.getIssueRisk('demo', { issueKey: 'PAY-201' });
    const second = await api.getIssueRisk('demo', { issueKey: 'PAY-202' });
    let resolveRefresh: ((value: typeof first) => void) | undefined;
    const refresh = new Promise<typeof first>((resolve) => {
      resolveRefresh = resolve;
    });
    const request = vi
      .spyOn(api, 'getIssueRisk')
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => refresh)
      .mockResolvedValueOnce(second);
    const view = render(<IssueRisk mode="demo" issueKey="PAY-201" embedded />);
    expect(await screen.findByText('+33.1 pts')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Re-assess' }));

    view.rerender(<IssueRisk mode="demo" issueKey="PAY-202" embedded />);
    expect(await screen.findByText(/PAY-202: Refund ledger reconciliation job/)).toBeInTheDocument();
    resolveRefresh?.(first);
    await waitFor(() => expect(screen.getByText(/PAY-202: Refund ledger reconciliation job/)).toBeInTheDocument());
    expect(screen.queryByText(/PAY-201: Instant refunds API endpoint/)).not.toBeInTheDocument();
    request.mockRestore();
  });

  it('rejects malformed deep links without throwing', () => {
    expect(() => parsePath('/demo/release/%E0%A4%A')).not.toThrow();
    expect(parsePath('/demo/release/%E0%A4%A')).toBeUndefined();
    expect(parsePath('/demo/release/demo-2.4.0')).toEqual({
      mode: 'demo',
      route: { name: 'release', releaseId: 'demo-2.4.0' },
    });
  });

  it('does not re-expose data from an earlier async dependency set', async () => {
    const resolvers = new Map<string, (value: string) => void>();
    function Probe({ token }: { token: string }) {
      const state = useAsync(
        () =>
          new Promise<string>((resolve) => {
            resolvers.set(token, resolve);
          }),
        [token],
      );
      return <div>{state.loading ? 'loading' : state.data}</div>;
    }

    const view = render(<Probe token="first" />);
    await act(async () => resolvers.get('first')?.('first result'));
    expect(screen.getByText('first result')).toBeInTheDocument();

    view.rerender(<Probe token="second" />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.queryByText('first result')).not.toBeInTheDocument();
    await waitFor(() => expect(resolvers.has('second')).toBe(true));
    await act(async () => resolvers.get('second')?.('second result'));
    expect(screen.getByText('second result')).toBeInTheDocument();
  });
});

describe('Path to Go summary', () => {
  it('counts the steps to Go for a release that is already Go with conditions, beyond the stored projections', async () => {
    const assessment = assessRelease(
      healthyContext({ pullRequests: Array.from({ length: 35 }, (_, i) => pullRequest(`${i + 1}`, { status: 'OPEN', issueKeys: ['REL-1'] })) }),
      { now: NOW },
    );
    expect(assessment.readiness.status).toBe('GO_WITH_CONDITIONS');
    const user = userEvent.setup();
    render(<RemediationTab assessment={assessment} policy={DEFAULT_POLICY} />);

    const path = screen.getByRole('region', { name: 'Path to Go' });
    expect(path).toHaveTextContent(/Complete steps 1–35 to reach Go \(projected risk 0\)/);
    expect(screen.getByText(/After step 35, the release is projected to be/)).toBeInTheDocument();
    await user.click(within(path).getByRole('button', { name: 'Select steps 1–35' }));
    expect(screen.getByRole('region', { name: 'What-if result' })).toHaveTextContent(/Risk 24 → 0/);
  });

  it('names the missing evidence when fixing every finding cannot reach Go', () => {
    const assessment = assessRelease(
      healthyContext({ vulnerabilities: [vulnerability('1')], dependencies: [], coverage: coverageAll('complete', { dependencies: 'error' }) }),
      { now: NOW },
    );
    expect(assessment.readiness.status).toBe('NO_GO');
    render(<RemediationTab assessment={assessment} policy={DEFAULT_POLICY} />);

    const path = screen.getByRole('region', { name: 'Path to Go' });
    expect(path).toHaveTextContent(/Fixing every finding does not reach Go:/);
    expect(within(path).getByRole('listitem')).toHaveTextContent(/dependenc/i);
    expect(within(path).queryByRole('button')).not.toBeInTheDocument();
  });
});

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DataSourceMode, IssueRiskResponse } from '../types';
import { api } from '../lib/api';
import { points, relativeTime } from '../lib/format';
import { useAsync } from '../hooks/useAsync';
import { ExternalLink, IssueLink } from '../components/Entities';
import { FindingCard } from '../components/FindingCard';
import { AlertIcon, ArrowLeftIcon, CheckCircleIcon, GaugeIcon, RefreshIcon } from '../components/Icons';
import { EmptyState, ErrorState, LoadingBlock, Spinner } from '../components/States';
import { Lozenge, ScoreGauge, VerdictBadge } from '../components/Visuals';

export interface IssueRiskProps {
  mode: DataSourceMode;
  /** Required in demo mode; in the live issue panel the backend reads the issue from the Forge context. */
  issueKey?: string;
  releaseId?: string;
  embedded?: boolean;
  onBack?: () => void;
  onOpenRelease?: (releaseId: string) => void;
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rg-stack rg-stack--tight">
      <div className="rg-row">
        <h2 className="rg-heading-4">{title}</h2>
        {count !== undefined ? <span className="rg-tab__count">{count}</span> : null}
      </div>
      {children}
    </section>
  );
}

export function IssueRisk({ mode, issueKey, releaseId: initialRelease, embedded = false, onBack, onOpenRelease }: IssueRiskProps) {
  const selectionScope = JSON.stringify([mode, issueKey, initialRelease]);
  const [releaseSelection, setReleaseSelection] = useState<{ scope: string; releaseId?: string }>({
    scope: selectionScope,
    releaseId: initialRelease,
  });
  const releaseId = releaseSelection.scope === selectionScope ? releaseSelection.releaseId : initialRelease;
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown>();
  const requestKey = JSON.stringify([mode, issueKey, releaseId]);
  const currentRequestKey = useRef(requestKey);
  useLayoutEffect(() => {
    currentRequestKey.current = requestKey;
  }, [requestKey]);
  const state = useAsync<{ requestKey: string; response: IssueRiskResponse }>(
    async () => ({ requestKey, response: await api.getIssueRisk(mode, { issueKey, releaseId }) }),
    [requestKey],
  );
  useEffect(() => {
    setRefreshError(undefined);
    setRefreshing(false);
  }, [mode, issueKey, releaseId]);
  const data = state.data?.requestKey === requestKey ? state.data.response : undefined;
  const view = data?.view;

  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(undefined);
    try {
      const response = await api.getIssueRisk(mode, { issueKey, releaseId: data?.selectedReleaseId, refresh: true });
      if (currentRequestKey.current === requestKey) state.setData({ requestKey, response });
    } catch (e) {
      // Keep showing the last result, but make the failed re-assessment visible.
      if (currentRequestKey.current === requestKey) setRefreshError(e);
    } finally {
      if (currentRequestKey.current === requestKey) setRefreshing(false);
    }
  };

  return (
    <div className="rg-stack">
      {onBack ? (
        <div>
          <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={onBack}>
            <ArrowLeftIcon size={12} /> Back
          </button>
        </div>
      ) : null}
      {embedded ? <h1 className="rg-visually-hidden">Release risk for {issueKey ?? data?.issueKey ?? 'this work item'}</h1> : null}
      {!embedded ? (
        <div className="rg-row">
          <h1>Release risk · {issueKey ?? data?.issueKey}</h1>
          {mode === 'demo' ? <span className="rg-lozenge rg-lozenge--discovery">Demo workspace</span> : null}
        </div>
      ) : null}

      {state.error ? <ErrorState error={state.error} onRetry={() => void state.reload()} /> : null}
      {refreshError ? <ErrorState error={refreshError} onRetry={() => void refresh()} /> : null}
      {state.loading && !data ? <LoadingBlock label="Assessing this work item's release…" rows={2} /> : null}

      {data && data.releases.length === 0 ? (
        <EmptyState
          icon={<GaugeIcon size={28} />}
          title="Not part of a release"
          description={`${data.issueKey} has no fix version, so it does not contribute to any release's risk. Add it to a version to include it in a release assessment.`}
        />
      ) : null}

      {data && data.releases.length > 1 ? (
        <label className="rg-row">
          <span className="rg-label">Release</span>
          <select
            className="rg-select"
            value={data.selectedReleaseId}
            onChange={(e) => setReleaseSelection({ scope: selectionScope, releaseId: e.target.value })}
          >
            {data.releases.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.released ? ' (released)' : ''}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {view ? (
        <>
          <section className="rg-card" style={{ padding: embedded ? 12 : 20 }}>
            <div className="rg-hero">
              <ScoreGauge score={view.releaseScore} level={view.releaseRiskLevel} size={embedded ? 72 : 112} caption="Release" />
              <div className="rg-stack rg-stack--tight">
                <div className="rg-row">
                  <VerdictBadge status={view.releaseStatus} />
                  <span className="rg-muted">
                    {view.release.name}
                    {view.release.projectName ? ` · ${view.release.projectName}` : ''}
                  </span>
                </div>
                <div>
                  <span className="rg-strong" style={{ fontSize: 18 }}>
                    {!view.inAssessedScope ? 'Not analysed' : view.contribution > 0 ? `+${points(view.contribution)} pts` : 'No scored risk'}
                  </span>{' '}
                  <span className="rg-muted">
                    {!view.inAssessedScope
                      ? '· not part of the assessed evidence'
                      : view.contribution > 0
                        ? `· ${view.shareOfReleaseRisk}% of release risk · rank ${view.rank} of ${view.rankedIssueCount} work items`
                        : 'from this work item'}
                  </span>
                </div>
                <span className="rg-subtlest">
                  {view.issue ? `${view.issue.key}: ${view.issue.summary} · ${view.issue.status} · ` : ''}
                  Assessed {relativeTime(view.assessedAt)}
                </span>
              </div>
            </div>
            <div className="rg-row" style={{ marginTop: 12 }}>
              {onOpenRelease ? (
                <button type="button" className="rg-button rg-button--primary rg-button--small" onClick={() => onOpenRelease(view.release.id)}>
                  Investigate release
                </button>
              ) : null}
              <button type="button" className="rg-button rg-button--small" onClick={() => void refresh()} disabled={refreshing}>
                {refreshing ? <Spinner label="Refreshing" /> : <RefreshIcon size={12} />} Re-assess
              </button>
            </div>
          </section>

          {!view.inAssessedScope ? (
            <div className="rg-banner rg-banner--warning" role="status">
              <span className="rg-banner__icon">
                <AlertIcon size={18} />
              </span>
              <span className="rg-grow">{view.scopeNote}</span>
            </div>
          ) : null}

          <Section title="Risks involving this work item" count={view.findings.length}>
            {view.findings.length === 0 ? (
              view.inAssessedScope ? (
                <div className="rg-row rg-muted">
                  <CheckCircleIcon size={14} /> No findings are attributed to this work item.
                </div>
              ) : (
                <span className="rg-muted rg-small">Not analysed in the latest assessment.</span>
              )
            ) : (
              view.findings.map((f) => <FindingCard key={f.fingerprint} finding={f} displayPoints={f.attributedPoints} defaultOpen={false} />)
            )}
          </Section>

          <div className={embedded ? 'rg-stack' : 'rg-grid rg-grid--two'}>
            <Section title="Blocking relationships" count={view.blockedBy.length + view.blocks.length}>
              {view.blockedBy.length === 0 && view.blocks.length === 0 ? <span className="rg-muted rg-small">No blocking links.</span> : null}
              {view.blockedBy.map((d) => (
                <div key={`by-${d.blockerKey}`} className="rg-row rg-small">
                  <Lozenge tone={d.blockerStatusCategory === 'done' ? 'success' : 'danger'}>Blocked by</Lozenge>
                  <IssueLink issueKey={d.blockerKey} />
                  <span className="rg-muted">
                    {d.blockerSummary} · {d.blockerStatus}
                  </span>
                </div>
              ))}
              {view.blocks.map((d) => (
                <div key={`blocks-${d.blockedKey}`} className="rg-row rg-small">
                  <Lozenge tone="info">Blocks</Lozenge>
                  <IssueLink issueKey={d.blockedKey} />
                </div>
              ))}
            </Section>

            <Section title="Impacted components" count={view.components.length}>
              {view.components.length === 0 ? <span className="rg-muted rg-small">No components on this work item.</span> : null}
              {view.components.map((c) => (
                <div key={c.id} className="rg-row rg-small">
                  <Lozenge tone={c.health === 'healthy' ? 'success' : c.health === 'unhealthy' ? 'danger' : c.health === 'degraded' ? 'warning' : 'neutral'}>{c.health}</Lozenge>
                  <ExternalLink url={c.url}>{c.name}</ExternalLink>
                  <span className="rg-muted">{c.ownerName ? `Owner: ${c.ownerName}` : c.ownerUnknown ? 'Owner unknown' : 'No owner'}</span>
                </div>
              ))}
            </Section>

            <Section title="Engineering context" count={view.pullRequests.length + view.deployments.length + view.builds.length + view.vulnerabilities.length}>
              {view.pullRequests.map((p) => (
                <div key={`pr-${p.id}`} className="rg-row rg-small">
                  <Lozenge tone={p.status === 'MERGED' ? 'success' : p.status === 'OPEN' || p.status === 'DRAFT' ? 'warning' : 'neutral'}>PR {p.status}</Lozenge>
                  <ExternalLink url={p.url}>{p.title}</ExternalLink>
                </div>
              ))}
              {view.deployments.map((d) => (
                <div key={`dep-${d.id}`} className="rg-row rg-small">
                  <Lozenge tone={d.state === 'SUCCESSFUL' ? 'success' : d.state === 'FAILED' || d.state === 'ROLLED_BACK' ? 'danger' : 'neutral'}>{d.state}</Lozenge>
                  <ExternalLink url={d.url}>{d.name}</ExternalLink>
                  <span className="rg-muted">{d.environment}</span>
                </div>
              ))}
              {view.builds.map((b) => (
                <div key={`build-${b.id}`} className="rg-row rg-small">
                  <Lozenge tone={b.state === 'SUCCESSFUL' ? 'success' : b.state === 'FAILED' ? 'danger' : 'neutral'}>Build {b.state}</Lozenge>
                  <ExternalLink url={b.url}>{b.name}</ExternalLink>
                </div>
              ))}
              {view.vulnerabilities.map((v) => (
                <div key={`vuln-${v.id}`} className="rg-row rg-small">
                  <Lozenge tone={v.status === 'OPEN' ? 'danger' : 'success'}>{v.severity} · {v.status}</Lozenge>
                  <ExternalLink url={v.url}>{v.identifier ?? v.title}</ExternalLink>
                </div>
              ))}
              {view.pullRequests.length + view.deployments.length + view.builds.length + view.vulnerabilities.length === 0 ? (
                <span className="rg-muted rg-small">No linked pull requests, builds, deployments or vulnerabilities were found.</span>
              ) : null}
            </Section>
          </div>
        </>
      ) : null}

      {data && !view && data.releases.length > 0 && !state.loading ? (
        <EmptyState
          title="This release has not been assessed yet"
          actions={
            <button type="button" className="rg-button rg-button--primary" onClick={() => void refresh()}>
              Assess now
            </button>
          }
        />
      ) : null}
    </div>
  );
}

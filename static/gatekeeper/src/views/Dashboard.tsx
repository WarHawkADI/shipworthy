import { useMemo, useState } from 'react';
import type { BootstrapResponse, DataSourceMode, ReadinessStatus, ReleaseListItem } from '../types';
import { api } from '../lib/api';
import { formatDateTime, pluralize, relativeTime, releaseDueText, confidenceTone } from '../lib/format';
import { STATUS_LABEL } from '../lib/shared';
import { useAsync } from '../hooks/useAsync';
import { ChevronRightIcon, GaugeIcon, RefreshIcon, SearchIcon, ShieldIcon, SparkIcon } from '../components/Icons';
import { EmptyState, ErrorState, LoadingBlock, Spinner } from '../components/States';
import { Meter, RiskLevelLozenge, ScoreGauge, VerdictBadge } from '../components/Visuals';

type StatusFilter = 'ALL' | ReadinessStatus | 'READY' | 'NOT_ASSESSED';

export interface DashboardProps {
  boot: BootstrapResponse;
  mode: DataSourceMode;
  onModeChange: (mode: DataSourceMode) => void;
  onOpenRelease: (releaseId: string) => void;
  onOpenHowItWorks: () => void;
}

const STATUS_ORDER: Record<ReadinessStatus, number> = { NO_GO: 0, NEEDS_INVESTIGATION: 1, GO_WITH_CONDITIONS: 2, GO: 3 };

function sortItems(items: ReleaseListItem[]): ReleaseListItem[] {
  return [...items].sort((a, b) => {
    const sa = a.latest ? STATUS_ORDER[a.latest.status] : 4;
    const sb = b.latest ? STATUS_ORDER[b.latest.status] : 4;
    if (sa !== sb) return sa - sb;
    const da = a.release.releaseDate ?? '9999';
    const db = b.release.releaseDate ?? '9999';
    return da.localeCompare(db) || a.release.name.localeCompare(b.release.name);
  });
}

export function Dashboard({ boot, mode, onModeChange, onOpenRelease, onOpenHowItWorks }: DashboardProps) {
  const [includeReleased, setIncludeReleased] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [progress, setProgress] = useState<string | undefined>();
  const [bulkError, setBulkError] = useState<unknown>();
  const list = useAsync(() => api.listReleases(mode, includeReleased), [mode, includeReleased]);

  const items = useMemo(() => sortItems(list.data?.releases ?? []), [list.data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (q && !`${item.release.name} ${item.release.description ?? ''}`.toLowerCase().includes(q)) return false;
      if (status === 'ALL') return true;
      if (status === 'NOT_ASSESSED') return !item.latest;
      if (status === 'READY') return item.latest?.status === 'GO' || item.latest?.status === 'GO_WITH_CONDITIONS';
      return item.latest?.status === status;
    });
  }, [items, query, status]);

  const stats = useMemo(() => {
    const assessed = items.filter((i) => i.latest);
    const count = (s: ReadinessStatus) => assessed.filter((i) => i.latest?.status === s).length;
    return {
      total: items.length,
      noGo: count('NO_GO'),
      investigate: count('NEEDS_INVESTIGATION'),
      ready: count('GO') + count('GO_WITH_CONDITIONS'),
      blockers: assessed.reduce((sum, i) => sum + (i.latest?.blockerCount ?? 0), 0),
      notAssessed: items.length - assessed.length,
    };
  }, [items]);

  const assessAll = async () => {
    const targets = items.filter((i) => !i.latest || i.latest.stale);
    setBulkError(undefined);
    try {
      for (let index = 0; index < targets.length; index++) {
        const target = targets[index];
        if (!target) continue;
        setProgress(`Assessing ${target.release.name} (${index + 1} of ${targets.length})…`);
        await api.assessRelease(mode, target.release.id, true);
      }
    } catch (error) {
      setBulkError(error);
    } finally {
      setProgress(undefined);
      await list.reload();
    }
  };

  const toggleStatus = (next: StatusFilter) => setStatus((current) => (current === next ? 'ALL' : next));
  const pendingCount = items.filter((i) => !i.latest || i.latest.stale).length;
  const projectName = list.data?.projectName ?? (mode === 'demo' ? boot.demo.projectName : boot.projectKey);

  return (
    <div className="rg-stack rg-stack--loose">
      <header className="rg-header">
        <div className="rg-brand">
          <div className="rg-brand__mark">
            <ShieldIcon size={22} />
          </div>
          <div>
            <h1>Release Gatekeeper</h1>
            <div className="rg-brand__subtitle">
              {projectName ? `${projectName} · ` : ''}Evidence-based Go/No-Go for every release
            </div>
          </div>
        </div>
        <div className="rg-row">
          <div className="rg-segmented" role="group" aria-label="Data source">
            <button type="button" aria-pressed={mode === 'live'} onClick={() => onModeChange('live')}>
              Live data
            </button>
            <button type="button" aria-pressed={mode === 'demo'} onClick={() => onModeChange('demo')}>
              Demo workspace
            </button>
          </div>
          <button type="button" className="rg-button rg-button--subtle" onClick={onOpenHowItWorks}>
            <GaugeIcon size={14} /> How scoring works
          </button>
          <button type="button" className="rg-button" onClick={() => void list.reload()} disabled={list.loading || Boolean(progress)}>
            <RefreshIcon size={14} /> Refresh
          </button>
        </div>
      </header>

      {list.error ? <ErrorState error={list.error} onRetry={() => void list.reload()} /> : null}
      {bulkError ? <ErrorState error={bulkError} /> : null}

      {list.loading && !list.data ? <LoadingBlock label="Loading releases…" rows={3} /> : null}

      {list.data ? (
        <>
          <section aria-label="Release summary" className="rg-grid rg-grid--stats">
            <StatCard label="Releases" value={stats.total} pressed={status === 'ALL'} onClick={() => setStatus('ALL')} />
            <StatCard label="No-Go" value={stats.noGo} tone={stats.noGo ? 'danger' : undefined} pressed={status === 'NO_GO'} onClick={() => toggleStatus('NO_GO')} />
            <StatCard
              label="Needs investigation"
              value={stats.investigate}
              tone={stats.investigate ? 'warning' : undefined}
              pressed={status === 'NEEDS_INVESTIGATION'}
              onClick={() => toggleStatus('NEEDS_INVESTIGATION')}
            />
            <StatCard label="Ready (Go)" value={stats.ready} tone={stats.ready ? 'success' : undefined} pressed={status === 'READY'} onClick={() => toggleStatus('READY')} />
            <StatCard label="Open blockers" value={stats.blockers} tone={stats.blockers ? 'danger' : undefined} />
            <StatCard label="Not assessed" value={stats.notAssessed} pressed={status === 'NOT_ASSESSED'} onClick={() => toggleStatus('NOT_ASSESSED')} />
          </section>

          {items.length > 0 && stats.notAssessed === items.length ? (
            <Onboarding pending={pendingCount} onAssessAll={() => void assessAll()} busy={Boolean(progress)} onOpenHowItWorks={onOpenHowItWorks} />
          ) : null}

          <section className="rg-card rg-card--flush" aria-label="Releases">
            <div className="rg-row rg-row--between" style={{ padding: '12px 16px', borderBottom: '1px solid var(--rg-border)' }}>
              <div className="rg-row">
                <label className="rg-row" style={{ position: 'relative' }}>
                  <span className="rg-visually-hidden">Search releases</span>
                  <span className="rg-muted" style={{ position: 'absolute', left: 10, top: 9 }}>
                    <SearchIcon size={14} />
                  </span>
                  <input className="rg-input" style={{ paddingLeft: 30, width: 220 }} placeholder="Search releases" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
                <label className="rg-row">
                  <span className="rg-visually-hidden">Filter by verdict</span>
                  <select className="rg-select" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                    <option value="ALL">All verdicts</option>
                    <option value="NO_GO">{STATUS_LABEL.NO_GO}</option>
                    <option value="NEEDS_INVESTIGATION">{STATUS_LABEL.NEEDS_INVESTIGATION}</option>
                    <option value="READY">Ready (Go or Go with conditions)</option>
                    <option value="GO_WITH_CONDITIONS">{STATUS_LABEL.GO_WITH_CONDITIONS}</option>
                    <option value="GO">{STATUS_LABEL.GO}</option>
                    <option value="NOT_ASSESSED">Not assessed</option>
                  </select>
                </label>
                <label className="rg-checkbox">
                  <input type="checkbox" checked={includeReleased} onChange={(e) => setIncludeReleased(e.target.checked)} />
                  Include released
                </label>
              </div>
              <div className="rg-row">
                {progress ? (
                  <span className="rg-row rg-muted" role="status">
                    <Spinner label="Assessing" /> {progress}
                  </span>
                ) : null}
                <button type="button" className="rg-button rg-button--primary" onClick={() => void assessAll()} disabled={Boolean(progress) || pendingCount === 0}>
                  <SparkIcon size={14} /> {pendingCount ? `Assess ${pluralize(pendingCount, 'release')}` : 'All releases assessed'}
                </button>
              </div>
            </div>

            {items.length === 0 ? (
              <EmptyState
                icon={<GaugeIcon size={32} />}
                title={mode === 'live' ? 'No unreleased versions in this project' : 'The demo workspace has no releases'}
                description={
                  mode === 'live'
                    ? 'Create a version (release) in this project and add work items to it, or explore the demo workspace to see a complete assessment.'
                    : undefined
                }
                actions={
                  mode === 'live' ? (
                    <>
                      <button type="button" className="rg-button rg-button--primary" onClick={() => onModeChange('demo')}>
                        Explore the demo workspace
                      </button>
                      {!includeReleased ? (
                        <button type="button" className="rg-button" onClick={() => setIncludeReleased(true)}>
                          Include released versions
                        </button>
                      ) : null}
                    </>
                  ) : null
                }
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                title="No releases match your filters"
                actions={
                  <button
                    type="button"
                    className="rg-button"
                    onClick={() => {
                      setQuery('');
                      setStatus('ALL');
                    }}
                  >
                    Clear filters
                  </button>
                }
              />
            ) : (
              <div className="rg-table-wrap">
                <table className="rg-table rg-table--interactive">
                  <thead>
                    <tr>
                      <th>Release</th>
                      <th>Verdict</th>
                      <th>Risk</th>
                      <th>Blockers</th>
                      <th className="rg-hide-narrow">Evidence coverage</th>
                      <th className="rg-hide-narrow">Confidence</th>
                      <th className="rg-hide-narrow">Last assessed</th>
                      <th className="rg-hide-narrow">Decision</th>
                      <th>
                        <span className="rg-visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((item) => (
                      <ReleaseRow key={item.release.id} item={item} onOpen={() => onOpenRelease(item.release.id)} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <p className="rg-subtlest">
            {mode === 'demo'
              ? 'Demo workspace: synthetic data for illustration. It never reads or writes data on this site.'
              : 'Live data is read with your own permissions from Jira, Teamwork Graph and Confluence. Assessments you run are cached for you only.'}{' '}
            Updated {relativeTime(list.data.generatedAt)}.
          </p>
        </>
      ) : null}
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
  pressed,
  onClick,
}: {
  label: string;
  value: number;
  tone?: 'danger' | 'warning' | 'success';
  pressed?: boolean;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="rg-stat__label">{label}</span>
      <span className={`rg-stat__value${tone ? ` rg-stat__value--${tone}` : ''}`}>{value}</span>
    </>
  );
  if (!onClick) return <div className="rg-stat">{content}</div>;
  return (
    <button type="button" className="rg-stat" aria-pressed={pressed} onClick={onClick}>
      {content}
    </button>
  );
}

function ReleaseRow({ item, onOpen }: { item: ReleaseListItem; onOpen: () => void }) {
  const { release, latest, latestDecision } = item;
  return (
    <tr onClick={onOpen}>
      <td style={{ minWidth: 220 }}>
        <div className="rg-stack rg-stack--tight" style={{ gap: 2 }}>
          <span className="rg-row">
            <strong>{release.name}</strong>
            {release.released ? <span className="rg-lozenge rg-lozenge--success">Released</span> : null}
            {release.mode === 'demo' ? <span className="rg-lozenge rg-lozenge--discovery">Demo</span> : null}
          </span>
          {release.description ? <span className="rg-muted rg-small">{release.description}</span> : null}
          <span className="rg-subtlest">{releaseDueText(release.releaseDate, release.released)}</span>
        </div>
      </td>
      <td>{latest ? <VerdictBadge status={latest.status} /> : <span className="rg-lozenge">Not assessed</span>}</td>
      <td>
        {latest ? (
          <div className="rg-row" style={{ flexWrap: 'nowrap' }}>
            <ScoreGauge score={latest.score} level={latest.riskLevel} size={44} />
            <RiskLevelLozenge level={latest.riskLevel} />
          </div>
        ) : (
          <span className="rg-subtlest">—</span>
        )}
      </td>
      <td>
        {latest ? (
          <span className={latest.blockerCount ? 'rg-strong' : 'rg-muted'} style={latest.blockerCount ? { color: 'var(--rg-danger)' } : undefined}>
            {latest.blockerCount}
          </span>
        ) : (
          <span className="rg-subtlest">—</span>
        )}
      </td>
      <td className="rg-hide-narrow">
        {latest ? (
          <div className="rg-row" style={{ flexWrap: 'nowrap' }}>
            <div style={{ width: 72 }}>
              <Meter value={latest.coveragePercent} label="Evidence coverage" tone={latest.coveragePercent >= 80 ? 'success' : latest.coveragePercent >= 60 ? 'warning' : 'danger'} />
            </div>
            <span className="rg-small">{latest.coveragePercent}%</span>
          </div>
        ) : (
          <span className="rg-subtlest">—</span>
        )}
      </td>
      <td className="rg-hide-narrow">
        {latest ? <span className={`rg-lozenge rg-lozenge--${confidenceTone(latest.confidence)}`}>{latest.confidence}%</span> : <span className="rg-subtlest">—</span>}
      </td>
      <td className="rg-hide-narrow">
        {latest ? (
          <span title={formatDateTime(latest.assessedAt)} className={latest.stale ? 'rg-row' : undefined}>
            {relativeTime(latest.assessedAt)}
            {latest.stale ? <span className="rg-lozenge rg-lozenge--warning">Stale</span> : null}
          </span>
        ) : (
          <span className="rg-subtlest">Never</span>
        )}
      </td>
      <td className="rg-hide-narrow">
        {latestDecision ? (
          <span className="rg-stack rg-stack--tight" style={{ gap: 0 }}>
            <span className={`rg-lozenge rg-lozenge--${latestDecision.decision === 'GO' ? 'success' : 'danger'}`}>
              {latestDecision.decision === 'GO' ? 'Go' : 'No-Go'}
              {latestDecision.overridesRecommendation ? ' · override' : ''}
            </span>
            <span className="rg-subtlest">
              {latestDecision.actorName ?? 'Unknown'} · {relativeTime(latestDecision.decidedAt)}
            </span>
          </span>
        ) : (
          <span className="rg-subtlest">None</span>
        )}
      </td>
      <td style={{ textAlign: 'right' }}>
        <button
          type="button"
          className="rg-button rg-button--small"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          aria-label={`Investigate ${release.name}`}
        >
          Investigate <ChevronRightIcon size={12} />
        </button>
      </td>
    </tr>
  );
}

function Onboarding({ pending, onAssessAll, busy, onOpenHowItWorks }: { pending: number; onAssessAll: () => void; busy: boolean; onOpenHowItWorks: () => void }) {
  return (
    <section className="rg-card" aria-label="Getting started">
      <div className="rg-card__title">
        <h2 className="rg-heading-3">Know whether a release is safe to ship — in seconds</h2>
      </div>
      <div className="rg-steps">
        <div className="rg-step">
          <span className="rg-step__number">1</span>
          <div>
            <h3 className="rg-heading-4">Discover connected context</h3>
            <p className="rg-muted">Work items, blocking links, pull requests, deployments, vulnerabilities, components and runbooks linked to the release.</p>
          </div>
        </div>
        <div className="rg-step">
          <span className="rg-step__number">2</span>
          <div>
            <h3 className="rg-heading-4">Score it deterministically</h3>
            <p className="rg-muted">A transparent 0–100 risk score with explicit weights, caps and gates. Missing data lowers confidence — it never counts as safe.</p>
          </div>
        </div>
        <div className="rg-step">
          <span className="rg-step__number">3</span>
          <div>
            <h3 className="rg-heading-4">Decide and keep an audit trail</h3>
            <p className="rg-muted">Fix what matters first, then record Go/No-Go with a justification. The same engine answers in Rovo and in MCP clients.</p>
          </div>
        </div>
      </div>
      <div className="rg-row" style={{ marginTop: 16 }}>
        <button type="button" className="rg-button rg-button--primary" onClick={onAssessAll} disabled={busy || pending === 0}>
          <SparkIcon size={14} /> Assess {pluralize(pending, 'release')}
        </button>
        <button type="button" className="rg-button rg-button--subtle" onClick={onOpenHowItWorks}>
          See how scoring works
        </button>
      </div>
    </section>
  );
}

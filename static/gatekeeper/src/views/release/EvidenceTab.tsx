import { useState } from 'react';
import type { CategoryCoverage, ReleaseAssessment } from '../../types';
import { EVIDENCE_LABELS } from '../../lib/shared';
import { formatDate, formatDateTime, relativeTime, sentenceCase } from '../../lib/format';
import { ExternalLink, IssueLink } from '../../components/Entities';
import { SOURCE_LABEL } from '../../components/FindingCard';
import { ChevronDownIcon, ChevronRightIcon } from '../../components/Icons';
import { CoverageLozenge, Lozenge } from '../../components/Visuals';

function statusTone(category: string): string {
  if (category === 'done') return 'success';
  if (category === 'indeterminate') return 'info';
  return 'neutral';
}

function CoverageGrid({ coverage }: { coverage: CategoryCoverage[] }) {
  return (
    <div className="rg-grid rg-grid--two">
      {coverage.map((c) => (
        <div key={c.category} className="rg-card rg-card--sunken" style={{ padding: 12 }}>
          <div className="rg-row rg-row--between">
            <strong>{sentenceCase(EVIDENCE_LABELS[c.category])}</strong>
            <span className="rg-row" style={{ gap: 4 }}>
              {c.optional ? <Lozenge tone="discovery">Optional</Lozenge> : null}
              <CoverageLozenge state={c.state} />
            </span>
          </div>
          <div className="rg-subtlest" style={{ marginTop: 4 }}>
            {c.itemCount} item{c.itemCount === 1 ? '' : 's'}
            {c.sources.length ? ` · ${c.sources.map((s) => SOURCE_LABEL[s]).join(', ')}` : ''}
            {c.fetchedAt ? ` · ${relativeTime(c.fetchedAt)}` : ''}
          </div>
          {c.message ? (
            <p className="rg-small rg-muted" style={{ marginTop: 6 }}>
              {c.message}
            </p>
          ) : null}
          {c.waived ? (
            <p className="rg-small" style={{ marginTop: 6 }}>
              Your policy marks this source as optional, so this gap does not lower coverage or confidence. The area is still unverified.
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Collapsible({ title, count, children, defaultOpen = false }: { title: string; count: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rg-card rg-card--flush">
      <button
        type="button"
        className="rg-finding__header"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{ alignItems: 'center' }}
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        <span className="rg-grow rg-strong">{title}</span>
        <span className="rg-tab__count">{count}</span>
      </button>
      {open ? <div style={{ borderTop: '1px solid var(--rg-border)' }}>{count === 0 ? <p className="rg-muted" style={{ padding: 16 }}>Nothing collected.</p> : children}</div> : null}
    </section>
  );
}

export function EvidenceTab({ assessment }: { assessment: ReleaseAssessment }) {
  const e = assessment.entities;
  return (
    <div className="rg-stack rg-stack--loose">
      <section className="rg-stack rg-stack--tight">
        <h3>Evidence coverage</h3>
        <p className="rg-muted rg-small">
          Which sources were checked for this release. “Nothing linked” means the source was checked but returned no linked data — that area is unverified, not safe.
        </p>
        <CoverageGrid coverage={assessment.coverage.categories} />
      </section>

      <section className="rg-stack rg-stack--tight">
        <h3>Collected context</h3>
        <Collapsible title="Work items" count={e.issues.length} defaultOpen>
          <div className="rg-table-wrap">
            <table className="rg-table rg-table--compact">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Summary</th>
                  <th>Status</th>
                  <th className="rg-hide-narrow">Components</th>
                  <th className="rg-hide-narrow">Assignee</th>
                </tr>
              </thead>
              <tbody>
                {e.issues.map((i) => (
                  <tr key={i.key}>
                    <td className="rg-nowrap">
                      <IssueLink issueKey={i.key} />
                    </td>
                    <td>{i.summary}</td>
                    <td>
                      <Lozenge tone={statusTone(i.statusCategory)}>{i.status}</Lozenge>
                    </td>
                    <td className="rg-hide-narrow rg-small">{i.components.join(', ') || '—'}</td>
                    <td className="rg-hide-narrow rg-small">{i.assigneeName ?? 'Unassigned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Collapsible>

        <Collapsible title="Dependencies (issue links)" count={e.dependencies.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Blocking work item</th>
                <th>Status</th>
                <th>Blocks</th>
                <th className="rg-hide-narrow">Link type</th>
              </tr>
            </thead>
            <tbody>
              {e.dependencies.map((d) => (
                <tr key={`${d.blockerKey}-${d.blockedKey}-${d.kind}`}>
                  <td>
                    <IssueLink issueKey={d.blockerKey} /> <span className="rg-small rg-muted">{d.blockerSummary}</span>
                  </td>
                  <td>
                    <Lozenge tone={statusTone(d.blockerStatusCategory)}>{d.blockerStatus}</Lozenge>
                  </td>
                  <td>
                    <IssueLink issueKey={d.blockedKey} />
                  </td>
                  <td className="rg-hide-narrow rg-small">{d.linkType}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Pull requests" count={e.pullRequests.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Pull request</th>
                <th>Status</th>
                <th className="rg-hide-narrow">Work items</th>
                <th className="rg-hide-narrow">Updated</th>
              </tr>
            </thead>
            <tbody>
              {e.pullRequests.map((p) => (
                <tr key={`${p.repository ?? ''}#${p.id}`}>
                  <td>
                    <ExternalLink url={p.url}>{p.title}</ExternalLink>
                    <div className="rg-subtlest">{[p.repository, p.author, p.provider].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>
                    <Lozenge tone={p.status === 'MERGED' ? 'success' : p.status === 'OPEN' || p.status === 'DRAFT' ? 'warning' : 'neutral'}>{p.status}</Lozenge>
                  </td>
                  <td className="rg-hide-narrow rg-small">{p.issueKeys.join(', ')}</td>
                  <td className="rg-hide-narrow rg-small">{relativeTime(p.lastUpdated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Deployments" count={e.deployments.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Deployment</th>
                <th>Environment</th>
                <th>State</th>
                <th className="rg-hide-narrow">When</th>
              </tr>
            </thead>
            <tbody>
              {e.deployments.map((d) => (
                <tr key={d.id}>
                  <td>
                    <ExternalLink url={d.url}>{d.name}</ExternalLink>
                  </td>
                  <td className="rg-small">
                    {d.environment} <span className="rg-subtlest">({d.environmentType})</span>
                  </td>
                  <td>
                    <Lozenge tone={d.state === 'SUCCESSFUL' ? 'success' : d.state === 'FAILED' || d.state === 'ROLLED_BACK' ? 'danger' : 'neutral'}>{d.state}</Lozenge>
                  </td>
                  <td className="rg-hide-narrow rg-small" title={formatDateTime(d.lastUpdated)}>
                    {relativeTime(d.lastUpdated)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Builds" count={e.builds.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Build</th>
                <th>State</th>
                <th className="rg-hide-narrow">When</th>
              </tr>
            </thead>
            <tbody>
              {e.builds.map((b) => (
                <tr key={b.id}>
                  <td>
                    <ExternalLink url={b.url}>{b.name}</ExternalLink>
                  </td>
                  <td>
                    <Lozenge tone={b.state === 'SUCCESSFUL' ? 'success' : b.state === 'FAILED' ? 'danger' : 'neutral'}>{b.state}</Lozenge>
                  </td>
                  <td className="rg-hide-narrow rg-small">{relativeTime(b.lastUpdated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Vulnerabilities" count={e.vulnerabilities.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Vulnerability</th>
                <th>Severity</th>
                <th>Status</th>
                <th className="rg-hide-narrow">Components</th>
              </tr>
            </thead>
            <tbody>
              {e.vulnerabilities.map((v) => (
                <tr key={v.id}>
                  <td>
                    <ExternalLink url={v.url}>{v.identifier ?? v.id}</ExternalLink>
                    <div className="rg-subtlest">{v.title}</div>
                  </td>
                  <td>
                    <Lozenge tone={v.severity === 'critical' ? 'bold-danger' : v.severity === 'high' ? 'orange' : v.severity === 'medium' ? 'warning' : 'neutral'}>{v.severity}</Lozenge>
                  </td>
                  <td>
                    <Lozenge tone={v.status === 'OPEN' ? 'danger' : v.status === 'CLOSED' ? 'success' : 'neutral'}>{v.status}</Lozenge>
                  </td>
                  <td className="rg-hide-narrow rg-small">{v.componentNames.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Components" count={e.components.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Component</th>
                <th>Health</th>
                <th>Owner</th>
                <th className="rg-hide-narrow">Changed by</th>
              </tr>
            </thead>
            <tbody>
              {e.components.map((c) => (
                <tr key={c.id}>
                  <td>
                    <ExternalLink url={c.url}>{c.name}</ExternalLink>
                  </td>
                  <td>
                    <Lozenge tone={c.health === 'healthy' ? 'success' : c.health === 'unhealthy' ? 'danger' : c.health === 'degraded' ? 'warning' : 'neutral'}>
                      {c.health}
                      {c.healthScore !== undefined ? ` · ${c.healthScore}%` : ''}
                    </Lozenge>
                    {c.healthDetail ? <div className="rg-subtlest">{c.healthDetail}</div> : null}
                  </td>
                  <td className="rg-small">{c.ownerName ?? (c.ownerUnknown ? 'Unknown' : 'No owner')}</td>
                  <td className="rg-hide-narrow rg-small">{c.issueKeys.join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>

        <Collapsible title="Runbooks & documentation" count={e.documents.length}>
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Document</th>
                <th>Covers</th>
                <th>Last updated</th>
              </tr>
            </thead>
            <tbody>
              {e.documents.map((d) => (
                <tr key={d.id}>
                  <td>
                    <ExternalLink url={d.url}>{d.title}</ExternalLink>
                    {d.space ? <div className="rg-subtlest">{d.space}</div> : null}
                  </td>
                  <td className="rg-small">{d.componentNames.join(', ') || 'Release-level'}</td>
                  <td className="rg-small" title={formatDateTime(d.lastUpdated)}>
                    {formatDate(d.lastUpdated)} <span className="rg-subtlest">({relativeTime(d.lastUpdated)})</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Collapsible>
      </section>
      {assessment.warnings.length > 0 ? (
        <section className="rg-banner rg-banner--warning">
          <div className="rg-stack rg-stack--tight">
            <strong>Collection notes</strong>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {assessment.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}

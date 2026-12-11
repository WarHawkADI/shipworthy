import { useMemo, useState } from 'react';
import type { ReleaseAssessment, Severity } from '../../types';
import { layoutBlastRadius, MAP_CENTER, MAP_HEIGHT, MAP_LABEL_MARGIN, MAP_RINGS, MAP_WIDTH, MAX_MAP_ISSUES, type MapIssue } from '../../lib/blast-layout';
import { points } from '../../lib/format';
import { STATUS_LABEL } from '../../lib/shared';
import { useEntityNavigator } from '../../components/Entities';
import { EmptyState } from '../../components/States';
import { GaugeIcon } from '../../components/Icons';

const HEALTH_FILL: Record<string, string> = {
  healthy: 'var(--rg-success-bold)',
  degraded: 'var(--rg-warning-bold)',
  unhealthy: 'var(--rg-danger-bold)',
  unknown: 'var(--rg-border-bold)',
  none: 'var(--rg-surface-sunken)',
};

const SEVERITY_STROKE: Record<Severity, string> = {
  critical: 'var(--rg-danger-bold)',
  high: 'var(--rg-orange)',
  medium: 'var(--rg-warning-bold)',
  low: 'var(--rg-border-bold)',
  info: 'transparent',
};

const VERDICT_FILL: Record<ReleaseAssessment['readiness']['status'], string> = {
  NO_GO: 'var(--rg-danger-bold)',
  NEEDS_INVESTIGATION: 'var(--rg-discovery)',
  GO_WITH_CONDITIONS: 'var(--rg-warning-bold)',
  GO: 'var(--rg-success-bold)',
};

/** Labels are always drawn for small maps; on dense maps only for risky work items and the focused node. */
const ALWAYS_LABEL_UP_TO = 28;

function issueDescription(i: MapIssue): string {
  const parts = [
    `${i.key}${i.summary ? `: ${i.summary}` : ''}`,
    i.status ? `status ${i.status}` : undefined,
    i.risk > 0 ? `${points(i.risk)} risk points` : 'no scored risk',
    i.severity ? `worst finding ${i.severity}` : undefined,
    i.blocked ? 'blocked' : undefined,
    i.pullRequests ? `${i.pullRequests} unmerged pull request(s)` : undefined,
    i.vulnerabilities ? `${i.vulnerabilities} open vulnerability(ies)` : undefined,
    i.failedDeployments ? `${i.failedDeployments} failed deployment(s) or build(s)` : undefined,
  ];
  return parts.filter(Boolean).join(' · ');
}

export function BlastRadiusTab({ assessment }: { assessment: ReleaseAssessment }) {
  const nav = useEntityNavigator();
  const map = useMemo(() => layoutBlastRadius(assessment), [assessment]);
  const [active, setActive] = useState<string | undefined>();

  const related = useMemo(() => {
    if (!active) return undefined;
    const ids = new Set<string>([active]);
    for (const edge of map.edges) if (edge.ends.includes(active)) edge.ends.forEach((id) => ids.add(id));
    return ids;
  }, [active, map.edges]);

  if (assessment.scopeIssueKeys.length === 0) {
    return (
      <EmptyState
        icon={<GaugeIcon size={28} />}
        title="Nothing to map yet"
        description="This release has no work items, so it does not touch any components."
      />
    );
  }

  const dim = (id: string) => (related && !related.has(id) ? ' is-dim' : '');
  const focusProps = (id: string) => ({
    onMouseEnter: () => setActive(id),
    onMouseLeave: () => setActive(undefined),
    onFocus: () => setActive(id),
    onBlur: () => setActive(undefined),
  });
  const openOnKey = (key: string) => (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      nav.openIssue(key);
    }
  };
  const realComponents = map.components.filter((c) => !c.placeholder).length;
  const status = assessment.readiness.status;
  const labelAll = map.issues.length <= ALWAYS_LABEL_UP_TO;
  const nodeLabel = (id: string) => {
    if (id === 'release') return assessment.release.name;
    const [kind, key] = id.split(':', 2);
    if (kind === 'component') return key ?? id;
    if (kind === 'issue' || kind === 'blocker') return key ?? id;
    return id;
  };
  const relationships = map.edges.map((edge) => {
    const from = nodeLabel(edge.ends[0]);
    const to = nodeLabel(edge.ends[1]);
    return edge.kind === 'blocker'
      ? `${from} blocks ${to}.`
      : edge.kind === 'component'
        ? `${from} affects ${to}.`
        : `${to} changes ${from}.`;
  });

  return (
    <div className="rg-stack">
      <p className="rg-muted">
        {assessment.release.name} changes <strong>{map.totalIssues}</strong> work item{map.totalIssues === 1 ? '' : 's'} across{' '}
        <strong>{realComponents}</strong> component{realComponents === 1 ? '' : 's'}.
        {map.externalBlockers > 0 ? (
          <>
            {' '}
            <strong>{map.externalBlockers}</strong> open blocker{map.externalBlockers === 1 ? '' : 's'} reach in from outside the release.
          </>
        ) : null}{' '}
        Hover or focus a node to trace its connections; select a work item to see its risk.
        {map.hiddenIssues > 0 ? ` Showing the ${MAX_MAP_ISSUES} highest-risk work items; ${map.hiddenIssues} more are not drawn.` : ''}
      </p>
      <div className="rg-card rg-map">
        <svg
          viewBox={`${-MAP_LABEL_MARGIN} 0 ${MAP_WIDTH + MAP_LABEL_MARGIN * 2} ${MAP_HEIGHT}`}
          role="group"
          aria-label={`Blast radius map of ${assessment.release.name}`}
        >
          <defs>
            <marker id="rg-map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className="rg-map__arrow" />
            </marker>
          </defs>
          <ellipse cx={MAP_CENTER.x} cy={MAP_CENTER.y} rx={MAP_RINGS.component.rx} ry={MAP_RINGS.component.ry} className="rg-map__ring" />
          <ellipse cx={MAP_CENTER.x} cy={MAP_CENTER.y} rx={MAP_RINGS.issue.rx} ry={MAP_RINGS.issue.ry} className="rg-map__ring" />
          {map.blockers.length > 0 ? (
            <ellipse cx={MAP_CENTER.x} cy={MAP_CENTER.y} rx={MAP_RINGS.blocker.rx} ry={MAP_RINGS.blocker.ry} className="rg-map__ring" />
          ) : null}

          {map.edges.map((edge) => (
            <line
              key={edge.id}
              x1={edge.x1}
              y1={edge.y1}
              x2={edge.x2}
              y2={edge.y2}
              className={`rg-map__edge rg-map__edge--${edge.kind}${related && !(related.has(edge.ends[0]) && related.has(edge.ends[1])) ? ' is-dim' : ''}`}
              markerEnd={edge.kind === 'blocker' ? 'url(#rg-map-arrow)' : undefined}
            />
          ))}

          {map.components.map((c) => {
            const id = `component:${c.name}`;
            return (
              <g key={id} className={`rg-map__node${dim(id)}`} {...focusProps(id)}>
                <title>
                  {c.placeholder
                    ? `${c.issueCount} work item(s) without a component`
                    : `${c.name} · health ${c.health} · ${c.issueCount} work item(s) drawn · ${c.openRisks} open risk(s)${c.owner ? ` · owner ${c.owner}` : ''}`}
                </title>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={c.placeholder ? 10 : 17}
                  fill={HEALTH_FILL[c.health] ?? HEALTH_FILL.unknown}
                  className={`rg-map__component${c.placeholder ? ' rg-map__component--placeholder' : ''}`}
                />
                {c.openRisks > 0 ? (
                  <text x={c.x} y={c.y + 4} textAnchor="middle" className="rg-map__count">
                    {c.openRisks}
                  </text>
                ) : null}
                <text x={c.labelX} y={c.labelY} textAnchor={c.anchor} className="rg-map__label rg-map__label--component">
                  {c.name}
                </text>
              </g>
            );
          })}

          {map.issues.map((i) => {
            const id = `issue:${i.key}`;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-label={issueDescription(i)}
                className={`rg-map__node rg-map__node--interactive${dim(id)}`}
                onClick={() => nav.openIssue(i.key)}
                onKeyDown={openOnKey(i.key)}
                {...focusProps(id)}
              >
                <title>{issueDescription(i)}</title>
                <circle
                  cx={i.x}
                  cy={i.y}
                  r={i.radius}
                  className={`rg-map__issue${i.done ? ' is-done' : ''}`}
                  stroke={i.severity ? SEVERITY_STROKE[i.severity] : 'none'}
                  strokeWidth={i.severity ? 3 : 0}
                />
                {labelAll || i.risk > 0 || active === id ? (
                  <text x={i.labelX} y={i.labelY} textAnchor={i.anchor} className="rg-map__label">
                    {i.key}
                  </text>
                ) : null}
              </g>
            );
          })}

          {map.blockers.map((b) => {
            const id = `blocker:${b.key}`;
            const label = `Open blocker ${b.key}: ${b.summary} · ${b.status}${b.owner ? ` · ${b.owner}` : ''} · blocks ${b.targets.join(', ')}`;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-label={label}
                className={`rg-map__node rg-map__node--interactive${dim(id)}`}
                onClick={() => nav.openIssue(b.key)}
                onKeyDown={openOnKey(b.key)}
                {...focusProps(id)}
              >
                <title>{label}</title>
                <rect x={b.x - 8} y={b.y - 8} width={16} height={16} rx={2} transform={`rotate(45 ${b.x} ${b.y})`} className="rg-map__blocker" />
                <text x={b.labelX} y={b.labelY} textAnchor={b.anchor} className="rg-map__label rg-map__label--blocker">
                  {b.key}
                </text>
              </g>
            );
          })}

          <g className={`rg-map__node${dim('release')}`} {...focusProps('release')}>
            <title>{`${assessment.release.name} · risk ${assessment.score} · ${STATUS_LABEL[status]}`}</title>
            <circle cx={MAP_CENTER.x} cy={MAP_CENTER.y} r={44} fill={VERDICT_FILL[status]} className="rg-map__release" />
            <text x={MAP_CENTER.x} y={MAP_CENTER.y + 4} textAnchor="middle" className={`rg-map__score rg-map__score--${status}`}>
              {assessment.score}
            </text>
            <text x={MAP_CENTER.x} y={MAP_CENTER.y + 22} textAnchor="middle" className={`rg-map__caption rg-map__score--${status}`}>
              {STATUS_LABEL[status]}
            </text>
          </g>
        </svg>
      </div>
      <ul className="rg-map__legend" aria-label="Map legend">
        <li>
          <span className="rg-map__swatch" style={{ background: 'var(--rg-success-bold)' }} />
          <span className="rg-map__swatch" style={{ background: 'var(--rg-warning-bold)' }} />
          <span className="rg-map__swatch" style={{ background: 'var(--rg-danger-bold)' }} />
          <span className="rg-map__swatch" style={{ background: 'var(--rg-border-bold)' }} />
          Component health: healthy, degraded, unhealthy, unknown (number = open risks)
        </li>
        <li>
          <span className="rg-map__swatch rg-map__swatch--issue" />
          Work item: size = share of release risk, outline = worst finding, grey = done
        </li>
        <li>
          <span className="rg-map__swatch rg-map__swatch--blocker" />
          Open blocker outside the release; dashed arrows point at the work items it blocks
        </li>
      </ul>
      <details className="rg-card rg-map__text-view">
        <summary>Explore this blast radius as a text list</summary>
        <section aria-label="Blast radius text details" className="rg-stack">
          <div>
            <h3>Release</h3>
            <p>
              {assessment.release.name}: {STATUS_LABEL[status]}, risk {assessment.score} ({assessment.riskLevel}).
            </p>
          </div>
          <div>
            <h3>Impacted components</h3>
            <ul>
              {map.components.map((component) => (
                <li key={component.name}>
                  <strong>{component.name}</strong> — health {component.health}
                  {component.owner ? `, owner ${component.owner}` : ', owner not identified'}; {component.issueCount} mapped work item
                  {component.issueCount === 1 ? '' : 's'} and {component.openRisks} open risk{component.openRisks === 1 ? '' : 's'}.
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Work items</h3>
            <ul>
              {map.issues.map((issue) => (
                <li key={issue.key}>
                  <button
                    type="button"
                    className="rg-button rg-button--subtle rg-button--small"
                    onClick={() => nav.openIssue(issue.key)}
                    aria-label={`Open ${issueDescription(issue)}`}
                  >
                    {issue.key}
                  </button>{' '}
                  <span>{issueDescription(issue)}</span>
                </li>
              ))}
            </ul>
          </div>
          {map.blockers.length > 0 ? (
            <div>
              <h3>Open blockers outside this release</h3>
              <ul>
                {map.blockers.map((blocker) => (
                  <li key={blocker.key}>
                    <button
                      type="button"
                      className="rg-button rg-button--subtle rg-button--small"
                      onClick={() => nav.openIssue(blocker.key)}
                    >
                      {blocker.key}
                    </button>{' '}
                    {blocker.summary} · {blocker.status}
                    {blocker.owner ? ` · owner ${blocker.owner}` : ''} · blocks {blocker.targets.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <h3>Relationships</h3>
            <ul>
              {relationships.map((relationship, index) => (
                <li key={`${relationship}-${index}`}>{relationship}</li>
              ))}
            </ul>
          </div>
        </section>
      </details>

      <section className="rg-card rg-stack" aria-label="Graph intelligence">
        <div className="rg-row rg-row--between">
          <h3>Graph intelligence &amp; socio-technical signals</h3>
          <span className="rg-subtlest rg-small">
            {assessment.graph.nodeCount} nodes · {assessment.graph.edgeCount} edges · digest <code>{assessment.graph.graphDigest}</code>
          </span>
        </div>

        {assessment.graph.cycles.length > 0 ? (
          <div className="rg-banner rg-banner--danger" role="alert">
            <div className="rg-stack rg-stack--tight">
              <strong>
                Tarjan SCC detected {assessment.graph.cycles.length} circular blocking deadlock
                {assessment.graph.cycles.length === 1 ? '' : 's'}
              </strong>
              <ul style={{ margin: 0, paddingLeft: 18 }} className="rg-small">
                {assessment.graph.cycles.map((cycle) => (
                  <li key={cycle.nodes.join('+')}>{cycle.witnessCycle.join(' → ')}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        <div className="rg-grid rg-grid--stats">
          <div className="rg-stat">
            <span className="rg-stat__label">Cascade risk [L, U]</span>
            <span className="rg-stat__value" style={{ fontSize: 18 }}>
              {Math.round(assessment.graph.cascadeRisk.lowerBound * 100)}%–{Math.round(assessment.graph.cascadeRisk.upperBound * 100)}%
            </span>
            <span className="rg-subtlest">Max-path to Noisy-OR bound</span>
          </div>
          <div className="rg-stat">
            <span className="rg-stat__label">Propagation &amp; depth</span>
            <span className="rg-stat__value" style={{ fontSize: 18 }}>
              {Math.round(assessment.graph.propagationCost * 100)}% · {assessment.graph.maxDependencyDepth}-hop
            </span>
            <span className="rg-subtlest">
              {assessment.graph.cycles.length === 0 ? 'DAG verified (0 cycles)' : `${assessment.graph.cycles.length} cycle(s)`}
            </span>
          </div>
          <div className="rg-stat">
            <span className="rg-stat__label">Change dispersion</span>
            <span className="rg-stat__value" style={{ fontSize: 18, textTransform: 'capitalize' }}>
              {assessment.graph.dispersion.label}
            </span>
            <span className="rg-subtlest">
              Entropy {assessment.graph.dispersion.shannonEntropy} · Gini {assessment.graph.dispersion.giniSimpson}
            </span>
          </div>
          <div className="rg-stat">
            <span className="rg-stat__label">Release bus factor</span>
            <span className={`rg-stat__value${assessment.graph.busFactor.atRisk ? ' rg-stat__value--danger' : ''}`} style={{ fontSize: 18 }}>
              {assessment.graph.busFactor.value > 0 ? assessment.graph.busFactor.value : '—'}
            </span>
            <span className="rg-subtlest">{assessment.graph.busFactor.atRisk ? 'Single-owner bottleneck' : 'Avelino truck factor'}</span>
          </div>
        </div>

        <p className="rg-subtlest rg-small" style={{ margin: 0 }}>
          {assessment.graph.cascadeRisk.priorNote}
        </p>

        <div className="rg-grid rg-grid--two" style={{ alignItems: 'start' }}>
          <div className="rg-stack rg-stack--tight">
            <h4 className="rg-heading-4">Strongest propagation paths</h4>
            {assessment.graph.cascadeRisk.topPaths.length === 0 ? (
              <span className="rg-muted rg-small">No active failure propagation paths into this release.</span>
            ) : (
              <ol className="rg-stack rg-stack--tight rg-small" style={{ margin: 0, paddingLeft: 18 }}>
                {assessment.graph.cascadeRisk.topPaths.map((p) => (
                  <li key={p.path.join('->')}>
                    <strong>{p.path.join(' → ')}</strong>{' '}
                    <span className="rg-subtlest">({Math.round(p.probability * 100)}% prior)</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="rg-stack rg-stack--tight">
            <h4 className="rg-heading-4">Structural chokepoints</h4>
            {assessment.graph.chokepoints.length === 0 ? (
              <span className="rg-muted rg-small">No single-node chokepoints identified.</span>
            ) : (
              <ul className="rg-stack rg-stack--tight rg-small" style={{ margin: 0, paddingLeft: 18 }}>
                {assessment.graph.chokepoints.map((cp) => (
                  <li key={`${cp.type}:${cp.key}`}>
                    <strong>{cp.key}</strong> <span className="rg-subtlest">({cp.type})</span> — {cp.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="rg-stack rg-stack--tight">
          <h4 className="rg-heading-4">Ownership &amp; cross-team diagnostics</h4>
          <span className="rg-small rg-muted">{assessment.graph.busFactor.note}</span>
          {assessment.graph.coordinationFlags.length > 0 ? (
            <ul className="rg-stack rg-stack--tight rg-small" style={{ margin: 0, paddingLeft: 18 }}>
              {assessment.graph.coordinationFlags.map((flag) => (
                <li key={`${flag.blockerKey}->${flag.blockedKey}`}>
                  <strong>
                    {flag.blockerKey} → {flag.blockedKey}
                  </strong>{' '}
                  <span className="rg-muted">
                    ({flag.blockerProject} → {flag.blockedProject}
                    {flag.blockerOwner ? `, blocker owner: ${flag.blockerOwner}` : ''}) — cross-team coordination needed (diagnostic only).
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <span className="rg-subtlest rg-small">No cross-project blocking edges detected.</span>
          )}
        </div>
      </section>
    </div>
  );
}

import type { ReleaseAssessment, RiskCategory, ScoringPolicy, Severity } from '../../types';
import { points, SEVERITY_LABEL } from '../../lib/format';
import { STATUS_LABEL } from '../../lib/shared';

const CATEGORY_COLOR: Record<RiskCategory, string> = {
  blocking_dependency: 'var(--ds-chart-red-bold, #c9372c)',
  vulnerability: 'var(--ds-chart-magenta-bold, #ae4787)',
  failed_deployment: 'var(--ds-chart-orange-bold, #e56910)',
  unmerged_pull_request: 'var(--ds-chart-yellow-bold, #b38600)',
  component_health: 'var(--ds-chart-purple-bold, #8270db)',
  incomplete_scope: 'var(--ds-chart-blue-bold, #1d7afc)',
  component_ownership: 'var(--ds-chart-teal-bold, #2898bd)',
  missing_runbook: 'var(--ds-chart-green-bold, #22a06b)',
  stale_documentation: 'var(--ds-chart-lime-bold, #6a9a23)',
  missing_evidence: 'var(--ds-chart-gray-bold, #8590a2)',
};

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function BreakdownTab({ assessment, policy }: { assessment: ReleaseAssessment; policy: ScoringPolicy }) {
  const b = assessment.breakdown;
  const active = b.categories.filter((c) => c.findingCount > 0);
  const scale = Math.max(100, b.rawTotal);
  return (
    <div className="rg-stack rg-stack--loose">
      <section className="rg-card rg-stack">
        <h3>How this score was calculated</h3>
        <ol style={{ margin: 0, paddingLeft: 18 }} className="rg-stack rg-stack--tight">
          <li>
            Each finding earns <strong>points = category weight × severity multiplier</strong>.
          </li>
          <li>Points are summed per category and capped, so one noisy area cannot dominate the score.</li>
          <li>Capped categories are added up and clamped to 100. Contributions shown on findings add up to the score.</li>
          <li>Gates (critical blockers, critical vulnerabilities, failed production deployments) force a No-Go regardless of the score.</li>
        </ol>
        <div>
          <div className="rg-stacked" role="img" aria-label={`Score composition, total ${b.score}`}>
            {active.map((c) => (
              <div key={c.category} title={`${c.label}: ${points(c.cappedPoints)} pts`} style={{ width: `${(c.cappedPoints / scale) * 100}%`, background: CATEGORY_COLOR[c.category] }} />
            ))}
          </div>
          <div className="rg-row" style={{ marginTop: 8, gap: 12 }}>
            {active.map((c) => (
              <span key={c.category} className="rg-row rg-small" style={{ gap: 4 }}>
                <span className="rg-legend-swatch" style={{ background: CATEGORY_COLOR[c.category] }} />
                {c.label} ({points(c.cappedPoints)})
              </span>
            ))}
          </div>
        </div>
        <div className="rg-table-wrap">
          <table className="rg-table rg-table--compact">
            <thead>
              <tr>
                <th>Category</th>
                <th>Findings</th>
                <th>Weight</th>
                <th>Cap</th>
                <th>Raw points</th>
                <th>Counted</th>
              </tr>
            </thead>
            <tbody>
              {b.categories.map((c) => (
                <tr key={c.category} style={c.findingCount === 0 ? { color: 'var(--rg-text-subtlest)' } : undefined}>
                  <td>
                    <span className="rg-row" style={{ gap: 6 }}>
                      <span className="rg-legend-swatch" style={{ background: CATEGORY_COLOR[c.category] }} />
                      {c.label}
                    </span>
                  </td>
                  <td>{c.findingCount}</td>
                  <td>{c.weight}</td>
                  <td>{c.cap}</td>
                  <td>{points(c.rawPoints)}</td>
                  <td>
                    <strong>{points(c.cappedPoints)}</strong>
                    {c.capApplied ? <span className="rg-lozenge rg-lozenge--warning" style={{ marginLeft: 6 }}>capped</span> : null}
                  </td>
                </tr>
              ))}
              <tr>
                <td colSpan={5}>
                  <strong>Total</strong> {b.clamped ? <span className="rg-subtlest">(sum {points(b.rawTotal)}, clamped to 100)</span> : null}
                </td>
                <td>
                  <strong>{b.score}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div className="rg-grid rg-grid--two">
        <section className="rg-card rg-stack rg-stack--tight">
          <h3>Severity multipliers</h3>
          <div className="rg-row">
            {SEVERITIES.map((s) => (
              <span key={s} className="rg-chip">
                {SEVERITY_LABEL[s]} × {b.severityMultipliers[s]}
              </span>
            ))}
          </div>
          <h3 style={{ marginTop: 12 }}>Verdict thresholds</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="rg-small">
            <li>
              {STATUS_LABEL.NO_GO}: any gate, or score ≥ {policy.thresholds.noGo}
            </li>
            <li>
              {STATUS_LABEL.NEEDS_INVESTIGATION}: required evidence missing, coverage &lt; {policy.evidence.minCoveragePercent}% or confidence &lt;{' '}
              {policy.evidence.minConfidenceForGo}%
            </li>
            <li>
              {STATUS_LABEL.GO_WITH_CONDITIONS}: any high-severity finding, or score ≥ {policy.thresholds.conditionalGo}
            </li>
            <li>{STATUS_LABEL.GO}: otherwise</li>
          </ul>
        </section>
        <section className="rg-card rg-stack rg-stack--tight">
          <h3>Confidence</h3>
          <p className="rg-muted rg-small">Confidence = evidence strength × freshness. Sources with nothing linked earn reduced credit.</p>
          {assessment.confidence.factors.map((f) => (
            <div key={f.id} className="rg-row rg-row--between">
              <span>
                <strong>{f.label}</strong>
                <div className="rg-subtlest">{f.detail}</div>
              </span>
              <span className="rg-strong">{Math.round(f.value * 100)}%</span>
            </div>
          ))}
          <div className="rg-divider" />
          <div className="rg-subtlest">
            Reproducibility: engine {assessment.engineVersion} · policy {policy.version}
            {assessment.policyVersion !== policy.version ? ` (findings collected under ${assessment.policyVersion}; re-assess to apply it fully)` : ''} · evidence
            digest{' '}
            <code>{assessment.inputDigest}</code>
          </div>
          <div className="rg-subtlest">
            Assessment <code>{assessment.assessmentId}</code>
          </div>
        </section>
      </div>
    </div>
  );
}

import type { AssessmentSummary, ReleaseAssessment } from '../../types';
import { confidenceTone, formatDateTime, relativeTime } from '../../lib/format';
import { ClockIcon, InfoIcon } from '../../components/Icons';
import { Meter, ScoreGauge, Sparkline, VerdictBadge } from '../../components/Visuals';

export function AssessmentHero({ assessment, history, compact = false }: { assessment: ReleaseAssessment; history: AssessmentSummary[]; compact?: boolean }) {
  const { readiness, confidence, coverage, freshness, evidential } = assessment;
  const trend = history.map((h) => h.score);
  const coverageTone = coverage.percent >= 80 ? 'success' : coverage.percent >= 60 ? 'warning' : 'danger';
  const intervalTone = evidential.epistemicWidth === 0 ? 'success' : evidential.epistemicWidth <= 20 ? 'warning' : 'danger';
  return (
    <section className="rg-card" aria-label="Assessment summary">
      <div className="rg-hero">
        <ScoreGauge score={assessment.score} level={assessment.riskLevel} size={compact ? 96 : 148} />
        <div className="rg-stack rg-stack--tight">
          <div className="rg-row">
            <VerdictBadge status={readiness.status} large />
            {assessment.mode === 'demo' ? <span className="rg-lozenge rg-lozenge--discovery">Demo data</span> : <span className="rg-lozenge rg-lozenge--info">Live data</span>}
          </div>
          <h2 style={{ marginTop: 4 }}>{readiness.headline}</h2>
          {readiness.reasons.length > 0 ? (
            <ul className="rg-hero__reasons">
              {readiness.reasons.slice(0, compact ? 3 : 6).map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <div className="rg-metrics">
        <div>
          <div className="rg-metric__label" title={confidence.factors.map((f) => f.detail).join(' ')}>
            Confidence <InfoIcon size={12} />
          </div>
          <div className="rg-metric__value">
            <span className={`rg-lozenge rg-lozenge--${confidenceTone(confidence.score)}`} style={{ fontSize: 13, height: 24 }}>
              {confidence.score}% · {confidence.level}
            </span>
          </div>
        </div>
        <div>
          <div className="rg-metric__label">Evidence coverage</div>
          <div className="rg-metric__value rg-row" style={{ flexWrap: 'nowrap' }}>
            <span>{coverage.percent}%</span>
            <div style={{ width: 90 }}>
              <Meter value={coverage.percent} label="Evidence coverage" tone={coverageTone} />
            </div>
          </div>
        </div>
        <div>
          <div className="rg-metric__label">
            <ClockIcon size={12} /> Evidence freshness
          </div>
          <div className="rg-metric__value" title={formatDateTime(freshness.evidenceCollectedAt)}>
            {relativeTime(freshness.evidenceCollectedAt)}{' '}
            <span className={`rg-lozenge rg-lozenge--${freshness.status === 'fresh' ? 'success' : freshness.status === 'aging' ? 'warning' : 'danger'}`}>{freshness.status}</span>
          </div>
        </div>
        <div>
          <div className="rg-metric__label" title={evidential.summary}>
            Sound risk interval <InfoIcon size={12} />
          </div>
          <div className="rg-metric__value rg-row" style={{ gap: 6 }}>
            <span className="rg-strong">
              [{evidential.verifiedFloor}–{evidential.plausibleCeiling}]
            </span>
            <span className={`rg-lozenge rg-lozenge--${intervalTone}`}>
              {evidential.epistemicWidth === 0 ? '0 gap' : `±${evidential.epistemicWidth} gap`}
            </span>
          </div>
        </div>
        {!compact ? (
          <div>
            <div className="rg-metric__label">Risk trend</div>
            <div className="rg-metric__value">
              <Sparkline values={trend} label={`Risk score trend: ${trend.join(', ')}`} />
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function DeltaBanner({ assessment }: { assessment: ReleaseAssessment }) {
  const delta = assessment.delta;
  if (!delta || (delta.scoreChange === 0 && delta.resolved.length === 0 && delta.introduced.length === 0)) return null;
  const improved = delta.scoreChange < 0;
  return (
    <div className={`rg-banner ${improved ? 'rg-banner--success' : delta.scoreChange > 0 ? 'rg-banner--warning' : ''}`} role="status">
      <div className="rg-stack rg-stack--tight">
        <strong>
          What changed since {relativeTime(delta.previousAssessedAt)}: risk {delta.previousScore} → {assessment.score} ({delta.scoreChange > 0 ? '+' : ''}
          {delta.scoreChange})
        </strong>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {delta.explanation.slice(1, 7).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function StatStrip({ assessment }: { assessment: ReleaseAssessment }) {
  const s = assessment.stats;
  const items: Array<{ label: string; value: string | number; danger?: boolean }> = [
    { label: 'Release blockers', value: assessment.gatingFingerprints.length, danger: assessment.gatingFingerprints.length > 0 },
    { label: 'Open dependencies', value: s.openBlockers, danger: s.openBlockers > 0 },
    { label: 'Unmerged PRs', value: s.openPullRequests, danger: s.openPullRequests > 0 },
    { label: 'Failed deployments', value: s.failedDeployments, danger: s.failedDeployments > 0 },
    { label: 'Open vulnerabilities', value: s.openVulnerabilities, danger: s.criticalVulnerabilities > 0 },
    { label: 'Unhealthy components', value: s.unhealthyComponents, danger: s.unhealthyComponents > 0 },
    { label: 'Runbook issues', value: s.missingRunbooks + s.staleRunbooks, danger: s.missingRunbooks + s.staleRunbooks > 0 },
    { label: 'Work items done', value: `${s.doneIssueCount}/${s.issueCount}` },
  ];
  return (
    <section className="rg-grid rg-grid--signals" aria-label="Key signals">
      {items.map((item) => (
        <div key={item.label} className="rg-stat">
          <span className="rg-stat__label">{item.label}</span>
          <span className={`rg-stat__value${item.danger ? ' rg-stat__value--danger' : ''}`}>{item.value}</span>
        </div>
      ))}
    </section>
  );
}

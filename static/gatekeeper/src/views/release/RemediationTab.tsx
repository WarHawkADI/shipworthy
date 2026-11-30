import { useEffect, useState } from 'react';
import type { DataSourceMode, ProjectedOutcome, Recommendation, ReleaseAssessment, WhatIfResponse } from '../../types';
import { api } from '../../lib/api';
import { points, RISK_LEVEL_LABEL } from '../../lib/format';
import { STATUS_LABEL, stepsToReach } from '../../lib/shared';
import { describeError, EmptyState, Spinner } from '../../components/States';
import { CheckCircleIcon, RocketIcon, SparkIcon } from '../../components/Icons';
import { Lozenge, SeverityLozenge, VerdictBadge } from '../../components/Visuals';

const STATUS_TONE: Record<ProjectedOutcome['status'], string> = {
  GO: 'success',
  GO_WITH_CONDITIONS: 'warning',
  NEEDS_INVESTIGATION: 'info',
  NO_GO: 'danger',
};

function Projection({ outcome }: { outcome: ProjectedOutcome }) {
  return (
    <span className="rg-projection" title="Projected result once this step and all earlier steps are done">
      <span className="rg-subtlest">then</span>
      <strong>{outcome.score}</strong>
      <Lozenge tone={STATUS_TONE[outcome.status]}>{STATUS_LABEL[outcome.status]}</Lozenge>
    </span>
  );
}

function PathSummary({ assessment, onSelect }: { assessment: ReleaseAssessment; onSelect: (count: number) => void }) {
  const recs = assessment.recommendations;
  const status = assessment.readiness.status;
  const toConditional = stepsToReach(recs, 'GO_WITH_CONDITIONS');
  const toGo = stepsToReach(recs, 'GO');
  const at = (step: number | undefined): Recommendation | undefined => (step ? recs[step - 1] : undefined);
  const stepsText = (count: number) => (count === 1 ? 'step 1' : `steps 1–${count}`);

  let message: React.ReactNode;
  let select: number | undefined;
  if (status === 'GO') {
    message = 'This release is already Go. The remaining steps lower the score further.';
  } else if (status === 'GO_WITH_CONDITIONS' && toGo) {
    message = (
      <>
        Complete <strong>{stepsText(toGo)}</strong> to reach <strong>Go</strong> (projected risk {at(toGo)?.projectedAfter?.score}).
      </>
    );
    select = toGo;
  } else if (toConditional) {
    const conditional = at(toConditional)?.projectedAfter;
    message = (
      <>
        Complete <strong>{stepsText(toConditional)}</strong> to reach <strong>{STATUS_LABEL[conditional?.status ?? 'GO_WITH_CONDITIONS']}</strong> (projected
        risk {conditional?.score})
        {toGo && toGo !== toConditional ? (
          <>
            , and <strong>{stepsText(toGo)}</strong> to reach <strong>Go</strong> (projected risk {at(toGo)?.projectedAfter?.score})
          </>
        ) : null}
        .
      </>
    );
    select = toConditional;
  } else if (status === 'NEEDS_INVESTIGATION' || recs.some((r) => r.projectedAfter?.status === 'NEEDS_INVESTIGATION')) {
    message = 'Fixing findings alone does not reach Go: close the evidence gaps listed in the verdict too.';
  } else {
    message = 'The plan steps below lower the risk, but the projection does not reach Go within the projected steps.';
  }

  return (
    <section className="rg-path" aria-label="Path to Go">
      <span className="rg-path__icon" aria-hidden="true">
        <RocketIcon size={18} />
      </span>
      <div className="rg-grow rg-stack rg-stack--tight">
        <strong>Path to Go</strong>
        <span>{message}</span>
        <span className="rg-subtlest rg-small">
          Projected by the same engine, re-scoring every step so caps are respected. Projections assume today's evidence coverage.
        </span>
      </div>
      {select ? (
        <button type="button" className="rg-button rg-button--small" onClick={() => onSelect(select)}>
          Select {stepsText(select)}
        </button>
      ) : null}
    </section>
  );
}

function WhatIfPanel({
  mode,
  assessment,
  selected,
  onClear,
}: {
  mode: DataSourceMode;
  assessment: ReleaseAssessment;
  selected: Recommendation[];
  onClear: () => void;
}) {
  // A string key keeps the effect from re-running when the parent re-renders with the same selection.
  const fixesKey = selected.flatMap((r) => r.findingFingerprints).join('\n');
  const [state, setState] = useState<{ loading: boolean; data?: WhatIfResponse; error?: unknown }>({ loading: true });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    const timer = setTimeout(() => {
      api
        .simulateFixes(mode, assessment.release.id, fixesKey.split('\n'))
        .then((data) => !cancelled && setState({ loading: false, data }))
        .catch((error: unknown) => !cancelled && setState({ loading: false, error }));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mode, assessment.release.id, fixesKey]);

  const data = state.data;
  return (
    <section className="rg-whatif" aria-label="What-if result" aria-live="polite">
      <div className="rg-grow rg-stack rg-stack--tight">
        <span className="rg-label">
          What-if · {selected.length} {selected.length === 1 ? 'fix' : 'fixes'} selected
        </span>
        {state.error ? (
          <span className="rg-small">{describeError(state.error).message}</span>
        ) : data ? (
          <span className="rg-row">
            <span>
              Risk <strong>{data.current.score}</strong> → <strong className="rg-whatif__score">{data.projected.score}</strong>{' '}
              <span className="rg-subtlest">({RISK_LEVEL_LABEL[data.projected.riskLevel]})</span>
            </span>
            <VerdictBadge status={data.current.status} />
            <span aria-hidden="true">→</span>
            <VerdictBadge status={data.projected.status} />
            <span className="rg-subtlest rg-small">
              {data.projected.remainingGates === 0 ? 'No release blockers left' : `${data.projected.remainingGates} release blocker(s) left`}
            </span>
          </span>
        ) : null}
      </div>
      {state.loading ? <Spinner label="Calculating" /> : null}
      <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={onClear}>
        Clear
      </button>
    </section>
  );
}

export function RemediationTab({
  assessment,
  mode,
  onSimulateFix,
  busyPatchId,
}: {
  assessment: ReleaseAssessment;
  mode: DataSourceMode;
  onSimulateFix?: (patchId: string) => void;
  busyPatchId?: string;
}) {
  const recs = assessment.recommendations;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  useEffect(() => setSelectedIds([]), [assessment.assessmentId]);

  if (recs.length === 0) {
    return <EmptyState icon={<CheckCircleIcon size={32} />} title="Nothing to remediate" description="No findings require action for this release." />;
  }
  const max = Math.max(...recs.map((r) => r.expectedScoreReduction), 1);
  const findingByFingerprint = new Map(assessment.findings.map((f) => [f.fingerprint, f]));
  const selected = recs.filter((r) => selectedIds.includes(r.id));
  const status = assessment.readiness.status;
  const toConditional = status === 'NO_GO' || status === 'NEEDS_INVESTIGATION' ? stepsToReach(recs, 'GO_WITH_CONDITIONS') : undefined;
  const toGo = status === 'GO' ? undefined : stepsToReach(recs, 'GO');
  const toggle = (id: string) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <div className="rg-stack">
      <PathSummary assessment={assessment} onSelect={(count) => setSelectedIds(recs.slice(0, count).map((r) => r.id))} />
      {selected.length > 0 ? <WhatIfPanel mode={mode} assessment={assessment} selected={selected} onClear={() => setSelectedIds([])} /> : null}
      <p className="rg-muted">
        Ordered so release blockers come first, then by the exact score reduction each fix produces. Tick steps to see what the release would look like
        if they were done.
      </p>
      <ol className="rg-stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {recs.map((rec, index) => {
          const finding = rec.findingFingerprints[0] ? findingByFingerprint.get(rec.findingFingerprints[0]) : undefined;
          const remediation = finding?.demoRemediation;
          const checked = selectedIds.includes(rec.id);
          const milestone =
            index + 1 === toGo ? 'Go' : index + 1 === toConditional ? STATUS_LABEL[rec.projectedAfter?.status ?? 'GO_WITH_CONDITIONS'] : undefined;
          return (
            <li key={rec.id} className="rg-stack rg-stack--tight">
              <div className={`rg-card${checked ? ' rg-card--selected' : ''}`} style={{ padding: 16 }}>
                <div className="rg-row rg-row--top" style={{ flexWrap: 'nowrap', gap: 16 }}>
                  <input
                    type="checkbox"
                    className="rg-step__check"
                    checked={checked}
                    onChange={() => toggle(rec.id)}
                    aria-label={`Include step ${rec.rank} in the what-if: ${rec.title}`}
                  />
                  <span className="rg-step__number">{rec.rank}</span>
                  <div className="rg-grow rg-stack rg-stack--tight">
                    <div className="rg-row">
                      <strong>{rec.title}</strong>
                      <SeverityLozenge severity={rec.severity} />
                      {rec.clearsGate ? <Lozenge tone="bold-danger">Clears a No-Go gate</Lozenge> : null}
                      <Lozenge>{rec.effort} effort</Lozenge>
                    </div>
                    <span>{rec.action}</span>
                    {rec.rationale ? <span className="rg-subtlest">{rec.rationale}</span> : null}
                    {rec.owner ? <span className="rg-small">Suggested owner: {rec.owner}</span> : null}
                  </div>
                  <div className="rg-stack rg-stack--tight" style={{ alignItems: 'flex-end', minWidth: 150, flex: '0 0 auto' }}>
                    <span className="rg-strong" style={{ color: 'var(--rg-success)' }}>
                      −{points(rec.expectedScoreReduction)} pts
                    </span>
                    <div className="rg-meter" style={{ width: 120 }} aria-hidden="true">
                      <div className="rg-meter__fill rg-meter__fill--success" style={{ width: `${(rec.expectedScoreReduction / max) * 100}%` }} />
                    </div>
                    {rec.projectedAfter ? <Projection outcome={rec.projectedAfter} /> : null}
                    {remediation && onSimulateFix ? (
                      <button
                        type="button"
                        className="rg-button rg-button--small"
                        disabled={busyPatchId !== undefined}
                        onClick={() => onSimulateFix(remediation.patchId)}
                        title="Demo only: simulate this fix and re-assess"
                      >
                        <SparkIcon size={12} /> {busyPatchId === remediation.patchId ? 'Simulating…' : 'Simulate fix'}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
              {milestone ? (
                <div className="rg-milestone" role="note">
                  <CheckCircleIcon size={14} /> After step {rec.rank}, the release is projected to be <strong>{milestone}</strong>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

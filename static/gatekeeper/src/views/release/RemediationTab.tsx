import { useEffect, useMemo, useState } from 'react';
import type { ProjectedOutcome, Recommendation, ReleaseAssessment, ScoringPolicy } from '../../types';
import { points, RISK_LEVEL_LABEL } from '../../lib/format';
import { computePathToGo, projectionInput, projectOutcome, STATUS_LABEL, type PathToGo } from '../../lib/shared';
import { EmptyState } from '../../components/States';
import { CheckCircleIcon, RocketIcon, SparkIcon } from '../../components/Icons';
import { Lozenge, SeverityLozenge, VerdictBadge } from '../../components/Visuals';

const STATUS_TONE: Record<ProjectedOutcome['status'], string> = {
  GO: 'success',
  GO_WITH_CONDITIONS: 'warning',
  NEEDS_INVESTIGATION: 'info',
  NO_GO: 'danger',
};

const stepsText = (count: number) => (count === 1 ? 'step 1' : `steps 1–${count}`);

function Projection({ outcome }: { outcome: ProjectedOutcome }) {
  return (
    <span className="rg-projection" title="Projected result once this step and all earlier steps are done">
      <span className="rg-subtlest">then</span>
      <strong>{outcome.score}</strong>
      <Lozenge tone={STATUS_TONE[outcome.status]}>{STATUS_LABEL[outcome.status]}</Lozenge>
    </span>
  );
}

function PathSummary({ assessment, path, onSelect }: { assessment: ReleaseAssessment; path: PathToGo; onSelect: (count: number) => void }) {
  const status = assessment.readiness.status;
  const scoreAfter = (step: number) => path.steps[step - 1]?.score;
  const toConditional = path.stepsToGoWithConditions;
  const toGo = path.stepsToGo;
  const notReached = path.evidenceGaps.length
    ? 'Fixing every finding does not reach Go:'
    : `Completing all ${assessment.recommendations.length} plan steps is not projected to reach Go.`;

  let message: React.ReactNode;
  let select: number | undefined;
  if (status === 'GO') {
    message = 'This release is already Go. The remaining steps lower the score further.';
  } else if (status === 'GO_WITH_CONDITIONS') {
    if (toGo) {
      message = (
        <>
          Complete <strong>{stepsText(toGo)}</strong> to reach <strong>Go</strong> (projected risk {scoreAfter(toGo)}).
        </>
      );
      select = toGo;
    } else {
      message = notReached;
    }
  } else if (toConditional) {
    message = (
      <>
        Complete <strong>{stepsText(toConditional)}</strong> to reach <strong>{STATUS_LABEL[path.steps[toConditional - 1]?.status ?? 'GO_WITH_CONDITIONS']}</strong>{' '}
        (projected risk {scoreAfter(toConditional)})
        {toGo && toGo !== toConditional ? (
          <>
            , and <strong>{stepsText(toGo)}</strong> to reach <strong>Go</strong> (projected risk {scoreAfter(toGo)})
          </>
        ) : null}
        .
      </>
    );
    select = toConditional;
  } else {
    message = notReached;
  }

  return (
    <section className="rg-path" aria-label="Path to Go">
      <span className="rg-path__icon" aria-hidden="true">
        <RocketIcon size={18} />
      </span>
      <div className="rg-grow rg-stack rg-stack--tight">
        <strong>Path to Go</strong>
        <span>{message}</span>
        <span className="rg-path__assumption">
          Projection only — not a new release assessment. It assumes today's evidence coverage and confidence; re-assess after the real fixes
          because new evidence may change the result.
        </span>
        {!toGo && path.evidenceGaps.length ? (
          <div className="rg-stack rg-stack--tight">
            <strong className="rg-small">Evidence still needed</strong>
            <ul className="rg-small" style={{ margin: 0, paddingLeft: 18 }}>
              {path.evidenceGaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {select ? (
        <button type="button" className="rg-button rg-button--small" onClick={() => onSelect(select)}>
          Select {stepsText(select)}
        </button>
      ) : null}
    </section>
  );
}

/** Re-scores the assessment on screen in the browser, with the same engine code and policy as the server. */
function WhatIfPanel({
  assessment,
  policy,
  selected,
  onClear,
}: {
  assessment: ReleaseAssessment;
  policy: ScoringPolicy;
  selected: Recommendation[];
  onClear: () => void;
}) {
  const fixesKey = selected.flatMap((r) => r.findingFingerprints).join('\n');
  const projected = useMemo(
    () => projectOutcome(projectionInput(assessment), new Set(fixesKey.split('\n')), policy),
    [assessment, policy, fixesKey],
  );
  return (
    <section className="rg-whatif" aria-label="What-if result" aria-live="polite">
      <div className="rg-grow rg-stack rg-stack--tight">
        <span className="rg-label">
          What-if · {selected.length} {selected.length === 1 ? 'fix' : 'fixes'} selected
        </span>
        <span className="rg-row">
          <span>
            Risk <strong>{assessment.score}</strong> → <strong className="rg-whatif__score">{projected.score}</strong>{' '}
            <span className="rg-subtlest">({RISK_LEVEL_LABEL[projected.riskLevel]})</span>
          </span>
          <VerdictBadge status={assessment.readiness.status} />
          <span aria-hidden="true">→</span>
          <VerdictBadge status={projected.status} />
          <span className="rg-subtlest rg-small">
            {projected.remainingGates === 0 ? 'No release blockers left' : `${projected.remainingGates} release blocker(s) left`}
          </span>
        </span>
        <span className="rg-small rg-whatif__assumption">
          Projection only, using today's evidence coverage and confidence. Re-assess the release after applying fixes.
        </span>
      </div>
      <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={onClear}>
        Clear
      </button>
    </section>
  );
}

export function RemediationTab({
  assessment,
  policy,
  onSimulateFix,
  busyPatchId,
}: {
  assessment: ReleaseAssessment;
  policy: ScoringPolicy;
  onSimulateFix?: (patchId: string) => void;
  busyPatchId?: string;
}) {
  const recs = assessment.recommendations;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  useEffect(() => setSelectedIds([]), [assessment.assessmentId]);
  const path = useMemo(
    () => computePathToGo(projectionInput(assessment), assessment.recommendations, assessment.readiness.status, policy),
    [assessment, policy],
  );

  if (recs.length === 0) {
    return (
      <EmptyState
        icon={<CheckCircleIcon size={32} />}
        title="Nothing to remediate"
        description={
          assessment.readiness.status === 'GO'
            ? 'No findings require action for this release.'
            : 'No findings require action, but the release is not Go yet because evidence is missing or out of date. See the reasons above, then re-assess.'
        }
      />
    );
  }
  const max = Math.max(...recs.map((r) => r.expectedScoreReduction), 1);
  const findingByFingerprint = new Map(assessment.findings.map((f) => [f.fingerprint, f]));
  const selected = recs.filter((r) => selectedIds.includes(r.id));
  const status = assessment.readiness.status;
  const toConditional = (status === 'NO_GO' || status === 'NEEDS_INVESTIGATION') && path.stepsToGoWithConditions ? path.stepsToGoWithConditions : undefined;
  const toGo = status !== 'GO' && path.stepsToGo ? path.stepsToGo : undefined;
  const toggle = (id: string) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <div className="rg-stack">
      <PathSummary assessment={assessment} path={path} onSelect={(count) => setSelectedIds(recs.slice(0, count).map((r) => r.id))} />
      {selected.length > 0 ? <WhatIfPanel assessment={assessment} policy={policy} selected={selected} onClear={() => setSelectedIds([])} /> : null}
      <p className="rg-muted">
        Ordered so release blockers come first, then by the exact score reduction each fix produces. Tick steps to see what the release would look like
        if they were done.
      </p>
      <ol className="rg-stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {recs.map((rec, index) => {
          const finding = rec.findingFingerprints[0] ? findingByFingerprint.get(rec.findingFingerprints[0]) : undefined;
          const remediation = finding?.demoRemediation;
          const checked = selectedIds.includes(rec.id);
          const projected = rec.projectedAfter ?? path.steps[index];
          const milestone =
            index + 1 === toGo ? 'Go' : index + 1 === toConditional ? STATUS_LABEL[projected?.status ?? 'GO_WITH_CONDITIONS'] : undefined;
          return (
            <li key={rec.id} className="rg-stack rg-stack--tight">
              <div className={`rg-card${checked ? ' rg-card--selected' : ''}`} style={{ padding: 16 }}>
                <div className="rg-step__layout">
                  <input
                    type="checkbox"
                    className="rg-step__check"
                    checked={checked}
                    onChange={() => toggle(rec.id)}
                    aria-label={`Include step ${rec.rank} in the what-if: ${rec.title}`}
                  />
                  <span className="rg-step__number">{rec.rank}</span>
                  <div className="rg-grow rg-stack rg-stack--tight rg-step__body">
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
                  <div className="rg-stack rg-stack--tight rg-step__actions">
                    <span className="rg-strong" style={{ color: 'var(--rg-success)' }}>
                      −{points(rec.expectedScoreReduction)} pts
                    </span>
                    <div className="rg-meter" style={{ width: 120 }} aria-hidden="true">
                      <div className="rg-meter__fill rg-meter__fill--success" style={{ width: `${(rec.expectedScoreReduction / max) * 100}%` }} />
                    </div>
                    {projected ? <Projection outcome={projected} /> : null}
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

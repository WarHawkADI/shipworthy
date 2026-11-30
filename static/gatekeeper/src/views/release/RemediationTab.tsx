import type { ReleaseAssessment } from '../../types';
import { points } from '../../lib/format';
import { EmptyState } from '../../components/States';
import { CheckCircleIcon, SparkIcon } from '../../components/Icons';
import { Lozenge, SeverityLozenge } from '../../components/Visuals';

export function RemediationTab({
  assessment,
  onSimulateFix,
  busyPatchId,
}: {
  assessment: ReleaseAssessment;
  onSimulateFix?: (patchId: string) => void;
  busyPatchId?: string;
}) {
  const recs = assessment.recommendations;
  if (recs.length === 0) {
    return <EmptyState icon={<CheckCircleIcon size={32} />} title="Nothing to remediate" description="No findings require action for this release." />;
  }
  const max = Math.max(...recs.map((r) => r.expectedScoreReduction), 1);
  const findingByFingerprint = new Map(assessment.findings.map((f) => [f.fingerprint, f]));
  return (
    <div className="rg-stack">
      <p className="rg-muted">
        Ordered so release blockers come first, then by the exact score reduction each fix produces (computed by re-scoring without the finding, so caps
        are respected).
      </p>
      <ol className="rg-stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {recs.map((rec) => {
          const finding = rec.findingFingerprints[0] ? findingByFingerprint.get(rec.findingFingerprints[0]) : undefined;
          const remediation = finding?.demoRemediation;
          return (
            <li key={rec.id} className="rg-card" style={{ padding: 16 }}>
              <div className="rg-row rg-row--top" style={{ flexWrap: 'nowrap', gap: 16 }}>
                <span className="rg-step__number">{rec.rank}</span>
                <div className="rg-grow rg-stack rg-stack--tight">
                  <div className="rg-row">
                    <strong>{rec.title}</strong>
                    <SeverityLozenge severity={rec.severity} />
                    {rec.clearsGate ? <Lozenge tone="bold-danger">Clears a No-Go gate</Lozenge> : null}
                    <Lozenge>{rec.effort} effort</Lozenge>
                  </div>
                  <span>{rec.action}</span>
                  <span className="rg-subtlest">{rec.rationale}</span>
                  {rec.owner ? <span className="rg-small">Suggested owner: {rec.owner}</span> : null}
                </div>
                <div className="rg-stack rg-stack--tight" style={{ alignItems: 'flex-end', minWidth: 140 }}>
                  <span className="rg-strong" style={{ color: 'var(--rg-success)' }}>
                    −{points(rec.expectedScoreReduction)} pts
                  </span>
                  <div className="rg-meter" style={{ width: 120 }} aria-hidden="true">
                    <div className="rg-meter__fill rg-meter__fill--success" style={{ width: `${(rec.expectedScoreReduction / max) * 100}%` }} />
                  </div>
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
            </li>
          );
        })}
      </ol>
    </div>
  );
}

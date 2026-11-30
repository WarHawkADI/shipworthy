import type { Finding, ReleaseAssessment } from '../../types';
import { FindingCard } from '../../components/FindingCard';
import { EmptyState } from '../../components/States';
import { CheckCircleIcon } from '../../components/Icons';
import { pluralize } from '../../lib/format';

export function FindingsTab({
  assessment,
  onSimulateFix,
  busyPatchId,
}: {
  assessment: ReleaseAssessment;
  onSimulateFix?: (patchId: string) => void;
  busyPatchId?: string;
}) {
  const blockers = assessment.findings.filter((f) => f.gating);
  const risks = assessment.findings.filter((f) => !f.gating && f.category !== 'missing_evidence' && f.severity !== 'info');
  const gaps = assessment.findings.filter((f) => !f.gating && (f.category === 'missing_evidence' || f.severity === 'info'));

  if (assessment.findings.length === 0) {
    return (
      <EmptyState
        icon={<CheckCircleIcon size={32} />}
        title="No risks found"
        description="Every readiness check passed with verified evidence."
      />
    );
  }

  const section = (title: string, description: string, findings: Finding[], tone: string) =>
    findings.length > 0 ? (
      <section className="rg-stack rg-stack--tight" aria-label={title}>
        <div className="rg-section-title">
          <h3>{title}</h3>
          <span className={`rg-lozenge rg-lozenge--${tone}`}>{findings.length}</span>
        </div>
        <p className="rg-muted rg-small" style={{ marginBottom: 4 }}>
          {description}
        </p>
        {findings.map((f) => (
          <FindingCard key={f.fingerprint} finding={f} onSimulateFix={onSimulateFix} busyPatchId={busyPatchId} />
        ))}
      </section>
    ) : null;

  return (
    <div className="rg-stack rg-stack--loose">
      {section(
        'Confirmed blockers',
        `Each of these forces a No-Go on its own. ${blockers.length ? `Resolve ${pluralize(blockers.length, 'blocker')} before deploying.` : ''}`,
        blockers,
        'bold-danger',
      )}
      {section('Potential risks', 'Risks that raise the score and may need sign-off, ordered by their contribution.', risks, 'warning')}
      {section(
        'Evidence gaps',
        'Areas that could not be verified. Missing data lowers confidence — it is never treated as proof of safety.',
        gaps,
        'discovery',
      )}
    </div>
  );
}

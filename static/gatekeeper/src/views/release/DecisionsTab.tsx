import { useEffect, useState } from 'react';
import type {
  AssessmentResponse,
  AuditVerification,
  Capabilities,
  DataSourceMode,
  DecisionRecord,
  ReleaseAssessment,
  ReleaseDecisionValue,
} from '../../types';
import { api, ApiCallError } from '../../lib/api';
import { formatDateTime, relativeTime } from '../../lib/format';
import { STATUS_LABEL } from '../../lib/shared';
import { ErrorState, Spinner } from '../../components/States';
import { AlertIcon, CheckCircleIcon, CopyIcon, HistoryIcon, XCircleIcon } from '../../components/Icons';
import { Lozenge, VerdictBadge } from '../../components/Visuals';

const MIN_JUSTIFICATION = 10;

function overrides(decision: ReleaseDecisionValue, assessment: ReleaseAssessment): boolean {
  const s = assessment.readiness.status;
  return (decision === 'GO' && (s === 'NO_GO' || s === 'NEEDS_INVESTIGATION')) || (decision === 'NO_GO' && s === 'GO');
}

export function DecisionsTab({
  mode,
  assessment,
  decisions,
  auditVerification,
  capabilities,
  onRecorded,
  onAssessmentChanged,
}: {
  mode: DataSourceMode;
  assessment: ReleaseAssessment;
  decisions: DecisionRecord[];
  auditVerification: AuditVerification;
  capabilities: Capabilities;
  onRecorded: (record: DecisionRecord) => void;
  onAssessmentChanged: (response: AssessmentResponse) => void;
}) {
  const [decision, setDecision] = useState<ReleaseDecisionValue | undefined>();
  const [justification, setJustification] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const [success, setSuccess] = useState<DecisionRecord | undefined>();
  const [basisNotice, setBasisNotice] = useState<string | undefined>();
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [manualBundle, setManualBundle] = useState<string | undefined>();

  const isOverride = decision ? overrides(decision, assessment) : false;
  const trimmed = justification.trim();
  const canSubmit = Boolean(decision) && trimmed.length >= MIN_JUSTIFICATION && (!isOverride || acknowledged) && !saving;

  useEffect(() => {
    setAcknowledged(false);
  }, [assessment.assessmentId]);

  const copyProofBundle = async () => {
    const payload = JSON.stringify(
      {
        certificate: assessment.certificate,
        certificateDigest: assessment.certificateDigest,
        merkleRoot: auditVerification.merkleRoot,
        checkpoint: auditVerification.checkpoint,
        decisions,
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(payload);
      setManualBundle(undefined);
      setCopiedBundle(true);
      setTimeout(() => setCopiedBundle(false), 2500);
    } catch {
      setCopiedBundle(false);
      setManualBundle(payload);
    }
  };

  const submit = async () => {
    if (!decision) return;
    setSaving(true);
    setError(undefined);
    setSuccess(undefined);
    try {
      const record = await api.recordDecision(
        mode,
        assessment.release.id,
        decision,
        trimmed,
        assessment.assessmentId,
        assessment.certificateDigest,
      );
      onRecorded(record);
      setSuccess(record);
      setBasisNotice(undefined);
      setDecision(undefined);
      setJustification('');
      setAcknowledged(false);
    } catch (e) {
      if (e instanceof ApiCallError && e.code === 'CONFLICT') {
        try {
          const refreshed = await api.getAssessment(mode, assessment.release.id);
          if (refreshed) {
            onAssessmentChanged(refreshed);
            setBasisNotice(
              'The evidence changed before this decision was saved. Review the refreshed score, verdict and confidence below, then confirm again.',
            );
          } else {
            setError(e);
          }
        } catch {
          setError(e);
        }
      } else {
        setError(e);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rg-grid rg-grid--two" style={{ alignItems: 'start' }}>
      <section className="rg-card rg-stack" aria-label="Record a decision">
        <div>
          <h3>Record Go/No-Go</h3>
          <p className="rg-muted rg-small" style={{ marginTop: 4 }}>
            Decisions are appended to an audit trail with a snapshot of the current assessment. Earlier decisions are never overwritten.
          </p>
        </div>
        {!capabilities.canRecordDecision ? (
          <div className="rg-banner">
            <span className="rg-banner__icon">
              <AlertIcon size={16} />
            </span>
            <span>{capabilities.decisionHint ?? 'You do not have permission to record decisions for this project.'}</span>
          </div>
        ) : (
          <>
            <div className="rg-row rg-small">
              Decision basis: <VerdictBadge status={assessment.readiness.status} /> · risk {assessment.score} · confidence {assessment.confidence.score}% ·
              assessed {formatDateTime(assessment.assessedAt)}
            </div>
            {basisNotice ? (
              <div className="rg-banner rg-banner--warning" role="alert">
                <span className="rg-banner__icon">
                  <AlertIcon size={16} />
                </span>
                <span>{basisNotice}</span>
              </div>
            ) : null}
            <div className="rg-choice" role="radiogroup" aria-label="Decision">
              {(['GO', 'NO_GO'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={decision === value}
                  data-value={value}
                  className="rg-choice__option"
                  onClick={() => {
                    setDecision(value);
                    setAcknowledged(false);
                  }}
                >
                  {value === 'GO' ? <CheckCircleIcon size={18} /> : <XCircleIcon size={18} />}
                  <span>
                    <strong>{value === 'GO' ? 'Go' : 'No-Go'}</strong>
                    <div className="rg-subtlest">{value === 'GO' ? 'Approve deployment' : 'Hold the release'}</div>
                  </span>
                </button>
              ))}
            </div>
            <label className="rg-field">
              <span className="rg-label">Justification (required)</span>
              <textarea
                className="rg-textarea"
                value={justification}
                maxLength={2000}
                placeholder="Why is this the right call? Reference the evidence, mitigations or approvals."
                onChange={(e) => setJustification(e.target.value)}
              />
              <span className="rg-subtlest">
                {trimmed.length < MIN_JUSTIFICATION ? `At least ${MIN_JUSTIFICATION} characters` : `${trimmed.length}/2000`}
              </span>
            </label>
            {isOverride ? (
              <div className="rg-banner rg-banner--warning" role="alert">
                <span className="rg-banner__icon">
                  <AlertIcon size={16} />
                </span>
                <div className="rg-stack rg-stack--tight">
                  <strong>This decision overrides the engine recommendation ({STATUS_LABEL[assessment.readiness.status]}).</strong>
                  <label className="rg-checkbox">
                    <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />I understand the override will be flagged in the audit trail.
                  </label>
                </div>
              </div>
            ) : null}
            {error ? <ErrorState error={error} /> : null}
            {success ? (
              <div className="rg-banner rg-banner--success" role="status">
                <span className="rg-banner__icon">
                  <CheckCircleIcon size={16} />
                </span>
                <span>
                  Recorded <strong>{success.decision === 'GO' ? 'Go' : 'No-Go'}</strong> as audit entry #{success.sequence}.
                </span>
              </div>
            ) : null}
            <div className="rg-row">
              <button type="button" className={`rg-button ${decision === 'NO_GO' ? 'rg-button--danger' : 'rg-button--primary'}`} disabled={!canSubmit} onClick={() => void submit()}>
                {saving ? <Spinner label="Saving" /> : null}
                {decision ? `Record ${decision === 'GO' ? 'Go' : 'No-Go'}` : 'Record decision'}
              </button>
              {mode === 'demo' ? <span className="rg-subtlest">Demo decisions are stored separately from live data.</span> : null}
            </div>
          </>
        )}
      </section>

      <section className="rg-card rg-stack" aria-label="Decision history">
        <div className="rg-row rg-row--between">
          <div className="rg-row">
            <HistoryIcon size={16} />
            <h3>Audit trail</h3>
            <span className="rg-tab__count">{decisions.length}</span>
          </div>
          <button
            type="button"
            className="rg-button rg-button--small"
            onClick={() => void copyProofBundle()}
            title="Copy the in-toto/SLSA VSA certificate and RFC 9162 Merkle proof bundle for offline verification"
          >
            {copiedBundle ? <CheckCircleIcon size={12} /> : <CopyIcon size={12} />}
            {copiedBundle ? 'Proof copied' : 'Copy VSA proof'}
          </button>
        </div>

        <div
          className={`rg-banner ${auditVerification.valid ? 'rg-banner--success' : 'rg-banner--danger'}`}
          role={auditVerification.valid ? 'status' : 'alert'}
        >
          <span className="rg-banner__icon">
            {auditVerification.valid ? <CheckCircleIcon size={16} /> : <AlertIcon size={16} />}
          </span>
          <div className="rg-stack rg-stack--tight rg-small">
            <strong>
              {auditVerification.valid
                ? `RFC 9162 Merkle transparency log verified (${auditVerification.checkedCount} ${auditVerification.checkedCount === 1 ? 'entry' : 'entries'})`
                : `Audit integrity violation detected (${auditVerification.violations.length})`}
            </strong>
            <span>
              Merkle root: <code>{auditVerification.merkleRoot.slice(0, 20)}…</code> · VSA digest:{' '}
              <code>{assessment.certificateDigest.slice(0, 16)}…</code>
            </span>
            {auditVerification.violations.length > 0 ? (
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {auditVerification.violations.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            ) : (
              <span className="rg-subtlest">{auditVerification.trustModelNote}</span>
            )}
          </div>
        </div>

        {manualBundle ? (
          <div className="rg-stack rg-stack--tight">
            <div className="rg-row rg-row--between">
              <strong className="rg-small">Offline verification bundle (RFC 8785 JCS + RFC 9162)</strong>
              <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={() => setManualBundle(undefined)}>
                Close
              </button>
            </div>
            <textarea className="rg-textarea" readOnly rows={8} value={manualBundle} aria-label="SLSA VSA and Merkle proof bundle JSON" />
          </div>
        ) : null}

        {decisions.length === 0 ? (
          <p className="rg-muted">No decisions have been recorded for this release yet.</p>
        ) : (
          <ol className="rg-timeline">
            {decisions.map((d) => (
              <li key={d.id} className="rg-timeline__item">
                <span className={`rg-timeline__dot rg-timeline__dot--${d.decision}`} aria-hidden="true" />
                <div className="rg-stack rg-stack--tight">
                  <div className="rg-row">
                    <Lozenge tone={d.decision === 'GO' ? 'bold-success' : 'bold-danger'}>{d.decision === 'GO' ? 'Go' : 'No-Go'}</Lozenge>
                    {d.overridesRecommendation ? <Lozenge tone="warning">Override</Lozenge> : null}
                    {d.leafHash ? <Lozenge tone="info">Merkle chained</Lozenge> : null}
                    <span className="rg-subtlest">#{d.sequence}</span>
                  </div>
                  <span>
                    <strong>{d.actor.displayName ?? 'Unknown user'}</strong>{' '}
                    <span className="rg-muted" title={formatDateTime(d.decidedAt)}>
                      · {relativeTime(d.decidedAt)} · via {d.channel === 'jira-ui' ? 'Jira' : 'Rovo / MCP agent'}
                    </span>
                  </span>
                  <blockquote style={{ margin: 0, paddingLeft: 10, borderLeft: '3px solid var(--rg-border)' }}>{d.justification}</blockquote>
                  <span className="rg-subtlest">
                    Assessment at decision: {STATUS_LABEL[d.assessment.status]} · risk {d.assessment.score} · confidence {d.assessment.confidence}% · coverage{' '}
                    {d.assessment.coveragePercent}%
                    {d.leafHash ? ` · leaf ${d.leafHash.slice(0, 12)}…` : ''}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

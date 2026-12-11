import { showFlag } from '@forge/bridge';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AssessmentResponse, BootstrapResponse, DataSourceMode, DecisionRecord } from '../types';
import { api } from '../lib/api';
import { formatDate, releaseDueText } from '../lib/format';
import { STATUS_LABEL, toReadinessBrief, verifyAuditTrail } from '../lib/shared';
import { useAsync } from '../hooks/useAsync';
import { ArrowLeftIcon, CheckCircleIcon, CopyIcon, RefreshIcon } from '../components/Icons';
import { ErrorState, LoadingBlock, Spinner } from '../components/States';
import { AssessmentHero, DeltaBanner, StatStrip } from './release/Hero';
import { BlastRadiusTab } from './release/BlastRadiusTab';
import { FindingsTab } from './release/FindingsTab';
import { RemediationTab } from './release/RemediationTab';
import { EvidenceTab } from './release/EvidenceTab';
import { BreakdownTab } from './release/BreakdownTab';
import { DecisionsTab } from './release/DecisionsTab';

type Tab = 'findings' | 'blast' | 'remediation' | 'evidence' | 'breakdown' | 'decisions';

export interface ReleaseDetailProps {
  boot: BootstrapResponse;
  mode: DataSourceMode;
  releaseId: string;
  onBack: () => void;
  onDemoStateChanged?: () => void;
}

function notify(title: string, description?: string, type: 'success' | 'info' | 'warning' | 'error' = 'success') {
  try {
    showFlag({ id: `rg-${Date.now()}`, title, description, type, isAutoDismiss: true });
  } catch {
    // Flags are unavailable outside Jira; the inline banners still show the result.
  }
}

export function ReleaseDetail({ boot, mode, releaseId, onBack, onDemoStateChanged }: ReleaseDetailProps) {
  const [tab, setTab] = useState<Tab>('findings');
  const [busy, setBusy] = useState<'assess' | undefined>();
  const [busyPatchId, setBusyPatchId] = useState<string | undefined>();
  const [actionError, setActionError] = useState<unknown>();
  const [copied, setCopied] = useState(false);
  /** Counts clipboard failures. While above zero the brief is shown for copying by hand; each failure selects it again. */
  const [manualCopyRequest, setManualCopyRequest] = useState(0);
  const manualBriefRef = useRef<HTMLTextAreaElement>(null);

  const requestKey = `${mode}:${releaseId}`;
  const state = useAsync<{ requestKey: string; response: AssessmentResponse }>(async () => {
    const cached = await api.getAssessment(mode, releaseId);
    return { requestKey, response: cached ?? (await api.assessRelease(mode, releaseId, false)) };
  }, [requestKey]);

  const data = state.data?.requestKey === requestKey ? state.data.response : undefined;
  // Built from what is on screen, so it stays current after a decision, a re-assessment or a simulated fix.
  const brief = useMemo(() => (data ? toReadinessBrief(data.assessment, data.policy, { decision: data.decisions[0] }) : undefined), [data]);

  useEffect(() => {
    setTab('findings');
    setCopied(false);
    setManualCopyRequest(0);
  }, [releaseId]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (manualCopyRequest === 0) return;
    manualBriefRef.current?.focus();
    manualBriefRef.current?.select();
  }, [manualCopyRequest]);

  const copyBrief = async () => {
    if (!brief) return;
    try {
      await navigator.clipboard.writeText(brief);
      setManualCopyRequest(0);
      setCopied(true);
      notify('Readiness brief copied', 'Paste it into a Confluence page, a Jira comment or a pull request.');
    } catch {
      setCopied(false);
      setManualCopyRequest((count) => count + 1);
    }
  };

  const reassess = async () => {
    setBusy('assess');
    setActionError(undefined);
    try {
      const next = await api.assessRelease(mode, releaseId, true);
      state.setData({ requestKey, response: next });
      const d = next.assessment.delta;
      notify(
        'Re-assessed with fresh evidence',
        d ? `Risk ${d.previousScore} → ${next.assessment.score}. ${STATUS_LABEL[next.assessment.readiness.status]}.` : `${STATUS_LABEL[next.assessment.readiness.status]} · risk ${next.assessment.score}`,
        'info',
      );
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(undefined);
    }
  };

  const simulateFix = async (patchId: string) => {
    setBusyPatchId(patchId);
    setActionError(undefined);
    try {
      const next = await api.applyDemoPatch(patchId);
      state.setData({ requestKey, response: next });
      onDemoStateChanged?.();
      const d = next.assessment.delta;
      notify('Simulated fix applied', d ? `Risk ${d.previousScore} → ${next.assessment.score} · ${STATUS_LABEL[next.assessment.readiness.status]}` : undefined);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyPatchId(undefined);
    }
  };

  const onRecorded = (record: DecisionRecord) => {
    if (!data) return;
    if (record.assessment.assessmentId === data.assessment.assessmentId) {
      const nextDecisions = [record, ...data.decisions];
      state.setData({
        requestKey,
        response: {
          ...data,
          decisions: nextDecisions,
          auditVerification: verifyAuditTrail(nextDecisions),
        },
      });
    } else {
      // The server collected fresh evidence before recording, so show the assessment the decision was based on.
      void state.reload();
    }
    notify(`Recorded ${record.decision === 'GO' ? 'Go' : 'No-Go'} for ${record.releaseName}`, record.overridesRecommendation ? 'Flagged as an override of the engine recommendation.' : undefined);
  };

  const release = data?.assessment.release;

  return (
    <div className="rg-stack rg-stack--loose">
      <div className="rg-stack rg-stack--tight">
        <div>
          <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={onBack}>
            <ArrowLeftIcon size={12} /> All releases
          </button>
        </div>
        <div className="rg-header" style={{ marginBottom: 0 }}>
          <div className="rg-stack rg-stack--tight">
            <div className="rg-row">
              <h1>{release?.name ?? 'Release'}</h1>
              {release?.mode === 'demo' ? <span className="rg-lozenge rg-lozenge--discovery">Demo workspace</span> : null}
            </div>
            {release ? (
              <span className="rg-muted">
                {release.description ? `${release.description} · ` : ''}
                {release.releaseDate ? `Release date ${formatDate(release.releaseDate)} (${releaseDueText(release.releaseDate, release.released)})` : releaseDueText(undefined, release.released)}
                {release.projectName ? ` · ${release.projectName}` : ''}
              </span>
            ) : null}
          </div>
          <div className="rg-row">
            <button
              type="button"
              className="rg-button"
              onClick={() => void copyBrief()}
              disabled={!data}
              title="Copy a Markdown summary of the verdict, blockers and path to Go for a Confluence page, a Jira comment or a pull request"
            >
              {copied ? <CheckCircleIcon size={14} /> : <CopyIcon size={14} />}
              {copied ? 'Copied' : 'Copy brief'}
            </button>
            <span className="rg-visually-hidden" role="status">
              {copied ? 'Readiness brief copied to the clipboard' : ''}
            </span>
            <button type="button" className="rg-button" onClick={() => setTab('decisions')} disabled={!data}>
              Record decision
            </button>
            <button type="button" className="rg-button rg-button--primary" onClick={() => void reassess()} disabled={!data || Boolean(busy) || Boolean(busyPatchId)}>
              {busy === 'assess' ? <Spinner label="Re-assessing" /> : <RefreshIcon size={14} />}
              {busy === 'assess' ? 'Collecting evidence…' : 'Re-assess'}
            </button>
          </div>
        </div>
      </div>

      {manualCopyRequest > 0 && brief ? (
        <section className="rg-card rg-stack rg-stack--tight" aria-label="Readiness brief">
          <div className="rg-row">
            <strong className="rg-grow">Readiness brief</strong>
            <button type="button" className="rg-button rg-button--subtle rg-button--small" onClick={() => setManualCopyRequest(0)}>
              Close
            </button>
          </div>
          <span className="rg-muted rg-small">The clipboard is not available here. Copy the brief below with Ctrl+C or ⌘C.</span>
          <textarea ref={manualBriefRef} className="rg-textarea" readOnly rows={14} value={brief} aria-label="Readiness brief in Markdown" />
        </section>
      ) : null}

      {state.error ? <ErrorState error={state.error} onRetry={() => void state.reload()} /> : null}
      {actionError ? <ErrorState error={actionError} /> : null}
      {state.loading && !data ? (
        <LoadingBlock
          label={mode === 'demo' ? 'Assessing the demo release…' : 'Collecting evidence from Jira, Teamwork Graph and Confluence…'}
          rows={4}
        />
      ) : null}

      {data ? (
        <>
          <AssessmentHero assessment={data.assessment} history={data.history} />
          <DeltaBanner assessment={data.assessment} />
          <StatStrip assessment={data.assessment} />
          <div className="rg-stack">
            <div className="rg-tabs" role="tablist" aria-label="Assessment details">
              {(
                [
                  ['findings', 'Findings', data.assessment.findings.length],
                  ['blast', 'Blast radius', undefined],
                  ['remediation', 'Remediation plan', data.assessment.recommendations.length],
                  ['evidence', 'Evidence', data.assessment.coverage.percent === 100 ? undefined : `${data.assessment.coverage.percent}%`],
                  ['breakdown', 'Score breakdown', undefined],
                  ['decisions', 'Decisions', data.decisions.length],
                ] as Array<[Tab, string, number | string | undefined]>
              ).map(([key, label, count]) => (
                <button key={key} type="button" role="tab" id={`tab-${key}`} aria-selected={tab === key} aria-controls={`panel-${key}`} className="rg-tab" onClick={() => setTab(key)}>
                  {label}
                  {count !== undefined ? <span className="rg-tab__count">{count}</span> : null}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
              {tab === 'blast' ? <BlastRadiusTab assessment={data.assessment} /> : null}
              {tab === 'findings' ? <FindingsTab assessment={data.assessment} onSimulateFix={mode === 'demo' ? simulateFix : undefined} busyPatchId={busyPatchId} /> : null}
              {tab === 'remediation' ? (
                <RemediationTab assessment={data.assessment} policy={data.policy} onSimulateFix={mode === 'demo' ? simulateFix : undefined} busyPatchId={busyPatchId} />
              ) : null}
              {tab === 'evidence' ? <EvidenceTab assessment={data.assessment} /> : null}
              {tab === 'breakdown' ? <BreakdownTab assessment={data.assessment} policy={data.policy} /> : null}
              {tab === 'decisions' ? (
                <DecisionsTab
                  mode={mode}
                  assessment={data.assessment}
                  decisions={data.decisions}
                  auditVerification={data.auditVerification}
                  capabilities={boot.capabilities}
                  onRecorded={onRecorded}
                  onAssessmentChanged={(next) => state.setData({ requestKey, response: next })}
                />
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

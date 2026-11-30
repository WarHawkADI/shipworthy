import { useState } from 'react';
import type { EvidenceSource, Finding } from '../types';
import { DEFAULT_POLICY } from '../lib/shared';
import { points, relativeTime } from '../lib/format';
import { EntityChip } from './Entities';
import { ChevronDownIcon, ChevronRightIcon, SparkIcon } from './Icons';
import { Lozenge, SeverityLozenge } from './Visuals';

export const SOURCE_LABEL: Record<EvidenceSource, string> = {
  demo: 'Demo data',
  jira: 'Jira',
  'teamwork-graph': 'Teamwork Graph',
  confluence: 'Confluence',
  compass: 'Compass',
  'app-storage': 'App storage',
};

export function sourceSummary(finding: Finding): string {
  const sources = [...new Set(finding.sources.map((s) => SOURCE_LABEL[s.source]))];
  const latest = finding.sources.map((s) => s.fetchedAt).sort().pop();
  if (sources.length === 0) return 'Derived from release scope';
  return `${sources.join(', ')}${latest ? ` · collected ${relativeTime(latest)}` : ''}`;
}

export interface FindingCardProps {
  finding: Finding;
  /** Points to display instead of the release contribution (issue-level attribution). */
  displayPoints?: number;
  defaultOpen?: boolean;
  onSimulateFix?: (patchId: string) => void;
  busyPatchId?: string;
}

export function FindingCard({ finding, displayPoints, defaultOpen, onSimulateFix, busyPatchId }: FindingCardProps) {
  const [open, setOpen] = useState(defaultOpen ?? finding.gating);
  const shown = displayPoints ?? finding.contribution;
  const capped = finding.points - finding.contribution > 0.05;
  const bodyId = `finding-${finding.fingerprint.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const remediation = finding.demoRemediation;
  return (
    <article className={`rg-finding rg-finding--${finding.severity}`} aria-label={finding.title}>
      <button type="button" className="rg-finding__header" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <span className="rg-muted" style={{ marginTop: 2 }}>
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </span>
        <span className="rg-grow rg-stack rg-stack--tight">
          <span className="rg-row">
            <SeverityLozenge severity={finding.severity} />
            {finding.gating ? <Lozenge tone="bold-danger">Blocks release</Lozenge> : null}
            <span className="rg-subtlest">{DEFAULT_POLICY.categories[finding.category].label}</span>
          </span>
          <span className="rg-finding__title">{finding.title}</span>
        </span>
        <span className="rg-finding__points" title="Points this finding adds to the release risk score">
          {shown > 0 ? `+${points(shown)}` : '0'} pts
        </span>
      </button>
      {open ? (
        <div className="rg-finding__body" id={bodyId}>
          {finding.discovered ? (
            <>
              <span className="rg-finding__label">What we found</span>
              <span>{finding.discovered}</span>
            </>
          ) : (
            <span className="rg-subtlest" style={{ gridColumn: '1 / -1' }}>
              Details of this lower-ranked finding were not stored because the release is very large. Its points still count toward the score.
            </span>
          )}
          {finding.whyItMatters ? (
            <>
              <span className="rg-finding__label">Why it matters</span>
              <span>{finding.whyItMatters}</span>
            </>
          ) : null}
          {finding.entities.length > 0 ? (
            <>
              <span className="rg-finding__label">Affected</span>
              <span className="rg-row">
                {finding.entities.slice(0, 12).map((e) => (
                  <EntityChip key={`${e.type}:${e.key}`} entity={e} />
                ))}
                {finding.entities.length > 12 ? <span className="rg-subtlest">+{finding.entities.length - 12} more</span> : null}
              </span>
            </>
          ) : null}
          {finding.nextStep ? (
            <>
              <span className="rg-finding__label">Next step</span>
              <span className="rg-strong">{finding.nextStep}</span>
            </>
          ) : null}
          <div className="rg-finding__footer">
            <span className="rg-subtlest">
              Source: {sourceSummary(finding)} · {points(finding.points)} raw pts
              {capped ? ` (capped to ${points(finding.contribution)})` : ''}
              {finding.owner ? ` · Owner: ${finding.owner}` : ''}
            </span>
            {remediation && onSimulateFix ? (
              <button
                type="button"
                className="rg-button rg-button--small"
                disabled={busyPatchId !== undefined}
                onClick={() => onSimulateFix(remediation.patchId)}
                title="Demo only: simulate this fix and re-assess"
              >
                <SparkIcon size={12} />
                {busyPatchId === remediation.patchId ? 'Simulating…' : remediation.label}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </article>
  );
}

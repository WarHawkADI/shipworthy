import type { AssessmentDelta, DeltaItem, ReadinessStatus, ReleaseAssessment } from '../models/assessment';
import { round1 } from '../utils/text';

export const STATUS_LABEL: Record<ReadinessStatus, string> = {
  GO: 'Go',
  GO_WITH_CONDITIONS: 'Go with conditions',
  NO_GO: 'No-Go',
  NEEDS_INVESTIGATION: 'Needs investigation',
};

type ComparableAssessment = Pick<
  ReleaseAssessment,
  'assessmentId' | 'assessedAt' | 'score' | 'readiness' | 'findings'
>;

/**
 * Explain how and why the score moved between two assessments of the same
 * release, finding by finding.
 */
export function computeDelta(previous: ComparableAssessment, current: ComparableAssessment): AssessmentDelta {
  const prev = new Map(previous.findings.map((f) => [f.fingerprint, f]));
  const curr = new Map(current.findings.map((f) => [f.fingerprint, f]));

  const resolved: DeltaItem[] = [];
  const introduced: DeltaItem[] = [];
  const changed: AssessmentDelta['changed'] = [];

  for (const [fp, f] of prev) {
    if (!curr.has(fp)) resolved.push({ fingerprint: fp, title: f.title, contribution: f.contribution });
  }
  for (const [fp, f] of curr) {
    const before = prev.get(fp);
    if (!before) {
      introduced.push({ fingerprint: fp, title: f.title, contribution: f.contribution });
    } else if (Math.abs(before.contribution - f.contribution) >= 0.05) {
      changed.push({ fingerprint: fp, title: f.title, contribution: f.contribution, previousContribution: before.contribution });
    }
  }

  const byContribution = (a: DeltaItem, b: DeltaItem): number => b.contribution - a.contribution;
  resolved.sort(byContribution);
  introduced.sort(byContribution);
  changed.sort((a, b) => Math.abs(b.contribution - b.previousContribution) - Math.abs(a.contribution - a.previousContribution));

  const scoreChange = current.score - previous.score;
  const explanation: string[] = [];
  explanation.push(
    scoreChange === 0
      ? `Risk score unchanged at ${current.score}.`
      : `Risk score ${scoreChange < 0 ? 'decreased' : 'increased'} from ${previous.score} to ${current.score} (${scoreChange > 0 ? '+' : ''}${scoreChange}).`,
  );
  if (previous.readiness.status !== current.readiness.status) {
    explanation.push(
      `Recommendation changed from ${STATUS_LABEL[previous.readiness.status]} to ${STATUS_LABEL[current.readiness.status]}.`,
    );
  }
  for (const r of resolved) explanation.push(`Resolved: ${r.title} (−${round1(r.contribution)} pts).`);
  for (const n of introduced) explanation.push(`New: ${n.title} (+${round1(n.contribution)} pts).`);
  for (const c of changed) {
    explanation.push(`Changed: ${c.title} (${round1(c.previousContribution)} → ${round1(c.contribution)} pts).`);
  }

  return {
    previousAssessmentId: previous.assessmentId,
    previousAssessedAt: previous.assessedAt,
    previousScore: previous.score,
    previousStatus: previous.readiness.status,
    scoreChange,
    resolved,
    introduced,
    changed,
    explanation,
  };
}

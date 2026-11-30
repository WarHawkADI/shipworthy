import type { ReleaseAssessment, RiskLevel } from '../models/assessment';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import { STATUS_LABEL } from './delta';
import { computePathToGo, projectionInput, type PathToGo } from './what-if';
import { round1 } from '../utils/text';

const LEVEL_LABEL: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  elevated: 'Elevated',
  high: 'High',
  critical: 'Critical',
};

const MIN_STEPS = 5;
const MAX_STEPS = 10;
const MAX_REASONS = 6;

const stepsReach = (count: number) => (count === 1 ? 'step 1 reaches' : `steps 1–${count} reach`);
const utc = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

function pathLine(assessment: ReleaseAssessment, path: PathToGo): string | undefined {
  const status = assessment.readiness.status;
  if (status === 'GO') return undefined;
  const reach = (steps: number, label: string) => `${stepsReach(steps)} ${label} (projected risk ${path.steps[steps - 1]?.score ?? '?'})`;
  const notReached = path.evidenceGaps.length
    ? `fixing every finding does not reach Go, because evidence is missing: ${path.evidenceGaps.join(' ')}`
    : `completing all ${assessment.recommendations.length} plan steps is not projected to reach Go.`;
  if (status === 'GO_WITH_CONDITIONS') return path.stepsToGo ? `${reach(path.stepsToGo, 'Go')}.` : notReached;
  const conditional = path.stepsToGoWithConditions;
  if (!conditional) return notReached;
  const first = reach(conditional, STATUS_LABEL[path.steps[conditional - 1]?.status ?? 'GO_WITH_CONDITIONS']);
  return path.stepsToGo && path.stepsToGo !== conditional ? `${first}; ${reach(path.stepsToGo, 'Go')}.` : `${first}.`;
}

/**
 * A Markdown brief of the assessment for Slack, Confluence or a Jira comment.
 * Built only from the assessment and the engine's projections, so it states exactly what the UI and the agent state.
 */
export function toReadinessBrief(assessment: ReleaseAssessment, policy: ScoringPolicy, options: { decision?: DecisionRecord } = {}): string {
  const { release, readiness } = assessment;
  const path = computePathToGo(projectionInput(assessment), assessment.recommendations, readiness.status, policy);
  const lines: string[] = [];

  const title = release.url ? `[${release.name.replace(/[[\]]/g, '\\$&')}](${release.url})` : release.name;
  // Blank lines keep each block a separate paragraph when Markdown is pasted into Confluence or Jira.
  lines.push(`**Release readiness: ${title} (${release.projectKey}) is ${STATUS_LABEL[readiness.status]}**`, '');
  lines.push(
    `Risk ${assessment.score}/100 (${LEVEL_LABEL[assessment.riskLevel]}) · confidence ${assessment.confidence.score}% (${assessment.confidence.level}) · evidence coverage ${assessment.coverage.percent}% · assessed ${utc(assessment.assessedAt)}`,
  );
  if (assessment.mode === 'demo') lines.push('', '_Demo workspace: synthetic data, not read from this site._');

  lines.push('', readiness.headline);
  for (const reason of readiness.reasons.slice(0, MAX_REASONS)) lines.push(`- ${reason}`);
  if (readiness.reasons.length > MAX_REASONS) lines.push(`- …and ${readiness.reasons.length - MAX_REASONS} more`);

  const pathText = pathLine(assessment, path);
  if (pathText) lines.push('', `**Path to Go:** ${pathText.charAt(0).toUpperCase()}${pathText.slice(1)}`);

  const recs = assessment.recommendations;
  if (recs.length > 0) {
    const listed = Math.min(recs.length, Math.max(MIN_STEPS, Math.min(MAX_STEPS, path.stepsToGo ?? 0)));
    lines.push('', '**Next steps**');
    recs.slice(0, listed).forEach((rec, index) => {
      const projected = rec.projectedAfter ?? path.steps[index];
      const owner = rec.owner ? ` (owner: ${rec.owner})` : '';
      const then = projected ? ` → ${projected.score}, ${STATUS_LABEL[projected.status]}` : '';
      lines.push(`${rec.rank}. ${rec.title}${owner}: −${round1(rec.expectedScoreReduction)} pts${then}`);
    });
    if (recs.length > listed) lines.push('', `…and ${recs.length - listed} more ${recs.length - listed === 1 ? 'step' : 'steps'} in Release Gatekeeper.`);
  }

  const decision = options.decision;
  if (decision) {
    const override = decision.overridesRecommendation ? ', overriding the engine recommendation' : '';
    lines.push(
      '',
      `**Latest decision:** ${decision.decision === 'GO' ? 'Go' : 'No-Go'} by ${decision.actor.displayName} on ${utc(decision.decidedAt)}${override}. “${decision.justification}”`,
    );
  }

  lines.push(
    '',
    `_Deterministic assessment by Release Gatekeeper · engine ${assessment.engineVersion} · policy ${assessment.policyVersion} · assessment ${assessment.assessmentId}_`,
  );
  return lines.join('\n');
}

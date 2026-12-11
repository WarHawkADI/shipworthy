import type { ReleaseAssessment, RiskLevel } from '../models/assessment';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import { STATUS_LABEL } from './delta';
import { EVIDENCE_LABELS } from './findings';
import { computePathToGo, projectionInput, type PathToGo } from './what-if';
import { safeHttpUrl } from '../utils/safety';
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

/** http(s) URLs in third-party text. Whitespace, angle brackets and square brackets end a URL. */
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>[\]]+/gi;

/** Drops sentence punctuation and unbalanced closing parentheses from the end of a URL, as GFM autolinks do. */
function trimUrl(candidate: string): string {
  let url = candidate;
  for (;;) {
    if (/[.,:;!?'"*_~”’»]$/.test(url)) url = url.slice(0, -1);
    else if (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1);
    else return url;
  }
}

function escapeInline(text: string): string {
  return (
    text
      .replace(/[\\`*_[\]<>~|]/g, '\\$&')
      // Renderers that link bare URLs keep backslash escapes in the link target, so anything URL-like left here stays plain text.
      .replace(/\b(https?):\/\//gi, '$1\\://')
      .replace(/\bwww\./gi, 'www\\.')
  );
}

/**
 * Renders text the engine did not write (work item, pull request and runbook titles, names,
 * justifications) as plain text on one line: no disguised links, images, HTML, headings, lists, code or emphasis.
 * Valid http(s) URLs become autolinks, so the visible text is always the link target.
 */
export function escapeMarkdown(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  let out = '';
  let last = 0;
  for (const match of collapsed.matchAll(URL_IN_TEXT)) {
    const start = match.index ?? last;
    const candidate = trimUrl(match[0]);
    const url = safeHttpUrl(candidate);
    if (!url || /[\s<>]/.test(url)) continue;
    out += `${escapeInline(collapsed.slice(last, start))}<${url}>`;
    last = start + candidate.length;
  }
  out += escapeInline(collapsed.slice(last));
  return (
    out
      // Heading, list and rule markers only count at the start of a line.
      .replace(/^(?=#{1,6}(?: |$))/, '\\')
      .replace(/^([+-])(?= |$|-)/, '\\$1')
      .replace(/^(\d{1,9})([.)])(?= |$)/, '$1\\$2')
  );
}

function pathLine(assessment: ReleaseAssessment, path: PathToGo): string | undefined {
  const status = assessment.readiness.status;
  if (status === 'GO') return undefined;
  const gaps = path.evidenceGaps.map(escapeMarkdown).join(' ');
  if (assessment.recommendations.length === 0) {
    return gaps ? `Nothing to fix, but Go needs more evidence: ${gaps} Re-assess to collect fresh evidence.` : undefined;
  }
  const reach = (steps: number, label: string) => `${stepsReach(steps)} ${label} (projected risk ${path.steps[steps - 1]?.score ?? '?'})`;
  const notReached = gaps
    ? `Fixing every finding does not reach Go: ${gaps}`
    : `Completing all ${assessment.recommendations.length} plan steps is not projected to reach Go.`;
  if (status === 'GO_WITH_CONDITIONS') return path.stepsToGo ? `${reach(path.stepsToGo, 'Go')}.` : notReached;
  const conditional = path.stepsToGoWithConditions;
  if (!conditional) return notReached;
  const first = reach(conditional, STATUS_LABEL[path.steps[conditional - 1]?.status ?? 'GO_WITH_CONDITIONS']);
  return path.stepsToGo && path.stepsToGo !== conditional ? `${first}; ${reach(path.stepsToGo, 'Go')}.` : `${first}.`;
}

/** The decision, judged against the assessment it was made on, which may be older than this one. */
function decisionLines(decision: DecisionRecord, assessment: ReleaseAssessment): string[] {
  const snapshot = decision.assessment;
  const engine = `${STATUS_LABEL[snapshot.status]} (risk ${snapshot.score})`;
  const basis = snapshot.assessmentId === assessment.assessmentId ? 'this assessment' : `the assessment of ${utc(snapshot.assessedAt)}`;
  const context = decision.overridesRecommendation ? `, overriding the engine's ${engine} on ${basis}` : `. The engine said ${engine} on ${basis}`;
  const who = escapeMarkdown(decision.actor.displayName ?? 'Unknown user');
  return [
    `**Latest decision:** ${decision.decision === 'GO' ? 'Go' : 'No-Go'} by ${who} on ${utc(decision.decidedAt)}${context}.`,
    '',
    `> ${escapeMarkdown(decision.justification)}`,
  ];
}

/**
 * A Markdown brief of the assessment for a Confluence page, a Jira comment or a pull request.
 * Built only from the assessment and the engine's projections, so it states exactly what the UI and the agent state.
 * `policy` must be the policy the assessment's verdict was evaluated with.
 */
export function toReadinessBrief(assessment: ReleaseAssessment, policy: ScoringPolicy, options: { decision?: DecisionRecord } = {}): string {
  const { release, readiness } = assessment;
  const path = computePathToGo(projectionInput(assessment), assessment.recommendations, readiness.status, policy);
  const lines: string[] = [];

  const name = escapeMarkdown(release.name);
  const url = safeHttpUrl(release.url)?.replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
  // Blank lines keep each block a separate paragraph when the Markdown is pasted into Confluence or Jira.
  lines.push(`**Release readiness: ${url ? `[${name}](${url})` : name} (${escapeMarkdown(release.projectKey)}) is ${STATUS_LABEL[readiness.status]}**`, '');
  lines.push(
    `Risk ${assessment.score}/100 (${LEVEL_LABEL[assessment.riskLevel]}) · confidence ${assessment.confidence.score}% (${assessment.confidence.level}) · evidence coverage ${assessment.coverage.percent}% · assessed ${utc(assessment.assessedAt)}`,
  );
  if (assessment.evidential.epistemicWidth > 0) {
    lines.push(
      `Sound risk interval: [${assessment.evidential.verifiedFloor}, ${assessment.evidential.plausibleCeiling}] (±${assessment.evidential.epistemicWidth} pts epistemic uncertainty from unverified or ageing sources)`,
    );
  }
  if (assessment.mode === 'demo') lines.push('', '_Demo workspace: synthetic data, not read from this site._');
  const waived = assessment.coverage.categories.filter((c) => c.waived).map((c) => EVIDENCE_LABELS[c.category]);
  if (waived.length > 0) lines.push('', `_Optional by policy, so these gaps do not lower coverage or confidence: ${waived.join(', ')}. These areas are unverified._`);

  lines.push('', escapeMarkdown(readiness.headline));
  for (const reason of readiness.reasons.slice(0, MAX_REASONS)) lines.push(`- ${escapeMarkdown(reason)}`);
  if (readiness.reasons.length > MAX_REASONS) lines.push(`- …and ${readiness.reasons.length - MAX_REASONS} more`);

  const pathText = pathLine(assessment, path);
  if (pathText) {
    lines.push('', `**Path to Go:** ${pathText.charAt(0).toUpperCase()}${pathText.slice(1)}`);
    lines.push('_Projection only: assumes today’s evidence coverage and confidence. Re-assess after the fixes to confirm readiness._');
  }

  const recs = assessment.recommendations;
  if (recs.length > 0) {
    const listed = Math.min(recs.length, Math.max(MIN_STEPS, Math.min(MAX_STEPS, path.stepsToGo ?? 0)));
    lines.push('', '**Next steps**');
    recs.slice(0, listed).forEach((rec, index) => {
      const projected = rec.projectedAfter ?? path.steps[index];
      const owner = rec.owner ? ` (owner: ${escapeMarkdown(rec.owner)})` : '';
      const then = projected ? ` → ${projected.score}, ${STATUS_LABEL[projected.status]}` : '';
      lines.push(`${rec.rank}. ${escapeMarkdown(rec.title)}${owner}: −${round1(rec.expectedScoreReduction)} pts${then}`);
    });
    if (recs.length > listed) lines.push('', `…and ${recs.length - listed} more ${recs.length - listed === 1 ? 'step' : 'steps'} in Shipworthy.`);
  }

  if (options.decision) lines.push('', ...decisionLines(options.decision, assessment));

  // The verdict uses `policy`; findings were collected under assessment.policyVersion, which differs after a settings change.
  const policyText =
    assessment.policyVersion === policy.version
      ? `policy ${escapeMarkdown(policy.version)}`
      : `policy ${escapeMarkdown(policy.version)} (findings collected under ${escapeMarkdown(assessment.policyVersion)}; re-assess to apply it fully)`;
  lines.push(
    '',
    `_Deterministic assessment by Shipworthy · engine ${escapeMarkdown(assessment.engineVersion)} · ${policyText} · assessment ${escapeMarkdown(assessment.assessmentId)}_`,
  );
  return lines.join('\n');
}

import type { ReleaseAssessment } from '../models/assessment';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import { EVIDENCE_LABELS } from './findings';
import { STATUS_LABEL } from './delta';
import { computePathToGo, projectionInput, type PathToGo } from './what-if';
import { round1 } from '../utils/text';

/** Plan steps included in agent output by default; more are included when the path to Go needs them. */
const DEFAULT_PLAN_STEPS = 8;
const MAX_PLAN_STEPS = 20;

function pathNote(assessment: ReleaseAssessment, path: PathToGo, listed: number): string {
  const assumption = 'Projections are computed by the same engine and assume evidence coverage stays as it is today.';
  if (assessment.readiness.status === 'GO') return 'The release is already Go.';
  const gaps = path.evidenceGaps.join(' ');
  if (assessment.recommendations.length === 0) {
    return gaps
      ? `There is nothing to fix, but Go needs more evidence: ${gaps} Re-assess to collect fresh evidence.`
      : 'There are no plan steps for this release; the verdict reasons explain what is needed.';
  }
  if (gaps) return `Fixing every finding still leaves the release in Needs investigation: ${gaps} ${assumption}`;
  if (path.stepsToGo === null) return `Completing all ${assessment.recommendations.length} plan steps is not projected to reach Go. ${assumption}`;
  const unlisted = path.stepsToGo > listed ? ` Only the first ${listed} steps are listed in remediationPlan.` : '';
  return `Counts follow the remediation plan order.${unlisted} ${assumption}`;
}

function projectedStep(outcome: PathToGo['steps'][number] | undefined): AgentAssessmentPayload['remediationPlan'][number]['projectedAfter'] {
  return outcome
    ? { riskScore: outcome.score, riskLevel: outcome.riskLevel, verdict: STATUS_LABEL[outcome.status], remainingBlockers: outcome.remainingGates }
    : undefined;
}

/**
 * Compact, structured output for Rovo and MCP callers. The model is told to
 * relay these numbers verbatim; it must never recompute or invent a score.
 */
export interface AgentAssessmentPayload {
  source: 'Shipworthy deterministic engine';
  dataSource: string;
  release: { id: string; name: string; projectKey: string; releaseDate?: string; released: boolean };
  verdict: { status: string; label: string; headline: string; reasons: string[] };
  riskScore: number;
  riskLevel: string;
  riskInterval: { verifiedFloor: number; plausibleCeiling: number; epistemicWidth: number; dominance: string };
  subjectiveOpinion: { beliefUnsafe: number; disbeliefSafe: number; uncertainty: number };
  confidencePercent: number;
  evidenceCoveragePercent: number;
  assessedAt: string;
  assessmentId: string;
  certificateDigest: string;
  engineVersion: string;
  policyVersion: string;
  blockers: Array<{ id: string; title: string; severity: string; points: number; affected: string[]; nextStep: string }>;
  topRisks: Array<{
    id: string;
    title: string;
    category: string;
    severity: string;
    points: number;
    discovered: string;
    whyItMatters: string;
    nextStep: string;
    affected: string[];
    sources: string[];
  }>;
  remediationPlan: Array<{
    rank: number;
    title: string;
    action: string;
    expectedScoreReduction: number;
    clearsGate: boolean;
    effort: string;
    owner?: string;
    /** Finding ids this step resolves; pass them to simulate_release_fixes. */
    fixes: string[];
    /** Projected result once this step and every earlier step are done. */
    projectedAfter?: { riskScore: number; riskLevel: string; verdict: string; remainingBlockers: number };
  }>;
  pathToGo: { stepsToGoWithConditions: number | null; stepsToGo: number | null; note: string };
  optimalRecourse: {
    toGoWithConditions: { reachable: boolean; plans: Array<{ label: string; steps: number; totalEffort: number; actions: string[]; irredundant: boolean }> };
    toGo: { reachable: boolean; plans: Array<{ label: string; steps: number; totalEffort: number; actions: string[]; irredundant: boolean }> };
    scopeTradeoffs: Array<{ label: string; descopedIssues: string[]; remainingFixSteps: number; remainingFixEffort: number; remainingStatus: string }>;
  };
  evidence: Array<{
    category: string;
    state: string;
    items: number;
    sources: string[];
    note?: string;
    /** The scoring policy marks this source as optional. */
    optional?: true;
    /** Optional source with nothing linked or not configured: the gap does not lower coverage or confidence, but the area is still unverified. */
    notCountedByPolicy?: true;
  }>;
  impactedComponents: Array<{ name: string; health: string; owner?: string }>;
  scoreBreakdown: Array<{ category: string; points: number; owenShapley: number; cap: number; capApplied: boolean; findings: number }>;
  latestDecision?: { decision: string; decidedAt: string; by?: string; justification: string; overridesRecommendation: boolean };
  changeSinceLastAssessment?: string[];
  warnings: string[];
  guidance: string;
}

export function toAgentPayload(
  assessment: ReleaseAssessment,
  policy: ScoringPolicy,
  options: { decisions?: DecisionRecord[]; maxFindings?: number } = {},
): AgentAssessmentPayload {
  const maxFindings = options.maxFindings ?? 8;
  const path = computePathToGo(projectionInput(assessment), assessment.recommendations, assessment.readiness.status, policy);
  // List enough steps for the model to name every step on the path to Go (within a sensible limit).
  const listed = Math.min(assessment.recommendations.length, Math.max(DEFAULT_PLAN_STEPS, Math.min(MAX_PLAN_STEPS, path.stepsToGo ?? 0)));
  const risky = assessment.findings.filter((f) => f.severity !== 'info');
  const latest = options.decisions?.[0];
  return {
    source: 'Shipworthy deterministic engine',
    dataSource: assessment.mode === 'demo' ? 'DEMO DATA (synthetic, clearly labelled; not from this site)' : 'Live data from this Atlassian site',
    release: {
      id: assessment.release.id,
      name: assessment.release.name,
      projectKey: assessment.release.projectKey,
      releaseDate: assessment.release.releaseDate,
      released: assessment.release.released,
    },
    verdict: {
      status: assessment.readiness.status,
      label: STATUS_LABEL[assessment.readiness.status],
      headline: assessment.readiness.headline,
      reasons: assessment.readiness.reasons.slice(0, 6),
    },
    riskScore: assessment.score,
    riskLevel: assessment.riskLevel,
    riskInterval: {
      verifiedFloor: assessment.evidential.verifiedFloor,
      plausibleCeiling: assessment.evidential.plausibleCeiling,
      epistemicWidth: assessment.evidential.epistemicWidth,
      dominance: assessment.evidential.dominance,
    },
    subjectiveOpinion: assessment.evidential.opinion,
    confidencePercent: assessment.confidence.score,
    evidenceCoveragePercent: assessment.coverage.percent,
    assessedAt: assessment.assessedAt,
    assessmentId: assessment.assessmentId,
    certificateDigest: assessment.certificateDigest,
    engineVersion: assessment.engineVersion,
    policyVersion: assessment.policyVersion,
    blockers: assessment.findings
      .filter((f) => f.gating)
      .map((f) => ({
        id: f.fingerprint,
        title: f.title,
        severity: f.severity,
        points: round1(f.contribution),
        affected: f.entities.map((e) => e.key),
        nextStep: f.nextStep,
      })),
    topRisks: risky.slice(0, maxFindings).map((f) => ({
      id: f.fingerprint,
      title: f.title,
      category: f.category,
      severity: f.severity,
      points: round1(f.contribution),
      discovered: f.discovered,
      whyItMatters: f.whyItMatters,
      nextStep: f.nextStep,
      affected: f.entities.map((e) => `${e.type}:${e.key}`),
      sources: [...new Set(f.sources.map((s) => s.source))],
    })),
    remediationPlan: assessment.recommendations.slice(0, listed).map((r, index) => ({
      rank: r.rank,
      title: r.title,
      action: r.action,
      expectedScoreReduction: r.expectedScoreReduction,
      clearsGate: r.clearsGate,
      effort: r.effort,
      owner: r.owner,
      fixes: r.findingFingerprints,
      projectedAfter: projectedStep(r.projectedAfter ?? path.steps[index]),
    })),
    pathToGo: {
      stepsToGoWithConditions: path.stepsToGoWithConditions,
      stepsToGo: path.stepsToGo,
      note: pathNote(assessment, path, listed),
    },
    optimalRecourse: {
      toGoWithConditions: {
        reachable: assessment.recourse.toGoWithConditions.reachable,
        plans: assessment.recourse.toGoWithConditions.paretoPlans.map((p) => ({
          label: p.label,
          steps: p.steps,
          totalEffort: p.totalEffort,
          actions: p.actionTitles,
          irredundant: p.irredundant,
        })),
      },
      toGo: {
        reachable: assessment.recourse.toGo.reachable,
        plans: assessment.recourse.toGo.paretoPlans.map((p) => ({
          label: p.label,
          steps: p.steps,
          totalEffort: p.totalEffort,
          actions: p.actionTitles,
          irredundant: p.irredundant,
        })),
      },
      scopeTradeoffs: assessment.recourse.scopeTradeoffs.map((s) => ({
        label: s.label,
        descopedIssues: s.descopedIssues,
        remainingFixSteps: s.remainingFixSteps,
        remainingFixEffort: s.remainingFixEffort,
        remainingStatus: STATUS_LABEL[s.remainingStatus],
      })),
    },
    evidence: assessment.coverage.categories.map((c) => ({
      category: EVIDENCE_LABELS[c.category],
      state: c.state,
      items: c.itemCount,
      sources: c.sources,
      note: c.message,
      ...(c.optional ? { optional: true as const } : {}),
      ...(c.waived ? { notCountedByPolicy: true as const } : {}),
    })),
    impactedComponents: assessment.entities.components.map((c) => ({ name: c.name, health: c.health, owner: c.ownerName })),
    scoreBreakdown: assessment.breakdown.categories
      .filter((c) => c.findingCount > 0)
      .map((c) => ({
        category: c.label,
        points: c.cappedPoints,
        owenShapley: assessment.attribution.categoryShapley[c.category] ?? c.cappedPoints,
        cap: c.cap,
        capApplied: c.capApplied,
        findings: c.findingCount,
      })),
    latestDecision: latest
      ? {
          decision: latest.decision,
          decidedAt: latest.decidedAt,
          by: latest.actor.displayName,
          justification: latest.justification,
          overridesRecommendation: latest.overridesRecommendation,
        }
      : undefined,
    changeSinceLastAssessment: assessment.delta?.explanation,
    warnings: assessment.warnings,
    guidance:
      'Report riskScore, verdict and findings exactly as given. Do not recalculate scores or infer risks that are not listed. Missing evidence means the area is unverified, not safe.',
  };
}

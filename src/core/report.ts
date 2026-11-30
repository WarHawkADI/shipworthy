import type { ReleaseAssessment } from '../models/assessment';
import type { DecisionRecord } from '../models/decision';
import { EVIDENCE_LABELS } from './findings';
import { STATUS_LABEL } from './delta';
import { round1 } from '../utils/text';

/**
 * Compact, structured output for Rovo and MCP callers. The model is told to
 * relay these numbers verbatim; it must never recompute or invent a score.
 */
export interface AgentAssessmentPayload {
  source: 'Release Gatekeeper deterministic engine';
  dataSource: string;
  release: { id: string; name: string; projectKey: string; releaseDate?: string; released: boolean };
  verdict: { status: string; label: string; headline: string; reasons: string[] };
  riskScore: number;
  riskLevel: string;
  confidencePercent: number;
  evidenceCoveragePercent: number;
  assessedAt: string;
  assessmentId: string;
  engineVersion: string;
  policyVersion: string;
  blockers: Array<{ title: string; severity: string; points: number; affected: string[]; nextStep: string }>;
  topRisks: Array<{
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
  remediationPlan: Array<{ rank: number; title: string; action: string; expectedScoreReduction: number; clearsGate: boolean; effort: string; owner?: string }>;
  evidence: Array<{ category: string; state: string; items: number; sources: string[]; note?: string }>;
  impactedComponents: Array<{ name: string; health: string; owner?: string }>;
  scoreBreakdown: Array<{ category: string; points: number; cap: number; capApplied: boolean; findings: number }>;
  latestDecision?: { decision: string; decidedAt: string; by?: string; justification: string; overridesRecommendation: boolean };
  changeSinceLastAssessment?: string[];
  warnings: string[];
  guidance: string;
}

export function toAgentPayload(
  assessment: ReleaseAssessment,
  options: { decisions?: DecisionRecord[]; maxFindings?: number } = {},
): AgentAssessmentPayload {
  const maxFindings = options.maxFindings ?? 8;
  const risky = assessment.findings.filter((f) => f.severity !== 'info');
  const latest = options.decisions?.[0];
  return {
    source: 'Release Gatekeeper deterministic engine',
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
    confidencePercent: assessment.confidence.score,
    evidenceCoveragePercent: assessment.coverage.percent,
    assessedAt: assessment.assessedAt,
    assessmentId: assessment.assessmentId,
    engineVersion: assessment.engineVersion,
    policyVersion: assessment.policyVersion,
    blockers: assessment.findings
      .filter((f) => f.gating)
      .map((f) => ({
        title: f.title,
        severity: f.severity,
        points: round1(f.contribution),
        affected: f.entities.map((e) => e.key),
        nextStep: f.nextStep,
      })),
    topRisks: risky.slice(0, maxFindings).map((f) => ({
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
    remediationPlan: assessment.recommendations.slice(0, 6).map((r) => ({
      rank: r.rank,
      title: r.title,
      action: r.action,
      expectedScoreReduction: r.expectedScoreReduction,
      clearsGate: r.clearsGate,
      effort: r.effort,
      owner: r.owner,
    })),
    evidence: assessment.coverage.categories.map((c) => ({
      category: EVIDENCE_LABELS[c.category],
      state: c.state,
      items: c.itemCount,
      sources: c.sources,
      note: c.message,
    })),
    impactedComponents: assessment.entities.components.map((c) => ({ name: c.name, health: c.health, owner: c.ownerName })),
    scoreBreakdown: assessment.breakdown.categories
      .filter((c) => c.findingCount > 0)
      .map((c) => ({ category: c.label, points: c.cappedPoints, cap: c.cap, capApplied: c.capApplied, findings: c.findingCount })),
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

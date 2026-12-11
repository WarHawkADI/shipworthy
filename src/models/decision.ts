import type { DataSourceMode } from './common';
import type { AssessmentSummary } from './assessment';

export type ReleaseDecisionValue = 'GO' | 'NO_GO';

/** How the decision was recorded. Agent calls cover both Rovo chat and MCP clients. */
export type DecisionChannel = 'jira-ui' | 'agent-action';

export interface DecisionActor {
  accountId?: string;
  displayName?: string;
}

/**
 * Immutable audit record. Records are append-only: a new decision never
 * overwrites an earlier one; `sequence` orders them per release.
 */
export interface DecisionRecord {
  id: string;
  sequence: number;
  mode: DataSourceMode;
  projectKey: string;
  releaseId: string;
  releaseName: string;
  decision: ReleaseDecisionValue;
  justification: string;
  decidedAt: string;
  channel: DecisionChannel;
  actor: DecisionActor;
  /** Snapshot of the assessment the decision was based on (aggregates only). */
  assessment: AssessmentSummary;
  /** True when the decision contradicts the engine recommendation (e.g. GO on NO_GO). */
  overridesRecommendation: boolean;
  /** Cryptographic SHA-256 digest of the in-toto/SLSA VSA readiness certificate this decision binds to. */
  certificateDigest?: string;
  /** Hash of the preceding decision leaf (64 zeros for sequence #1). */
  previousHash?: string;
  /** RFC 9162 leaf hash SHA-256(0x00 || JCS(decisionPayload)). */
  leafHash?: string;
  /** RFC 9162 Merkle tree root over decision entries 1..sequence at commit time. */
  merkleRoot?: string;
}

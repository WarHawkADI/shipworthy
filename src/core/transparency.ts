import type { AuditVerification, EvidentialBounds, GraphBlastAnalysis, OptimalRecourse, ReadinessCertificate } from '../models/analytics';
import type { AssessmentSummary, ReleaseAssessment } from '../models/assessment';
import type { DecisionRecord } from '../models/decision';
import type { ScoringPolicy } from '../models/policy';
import { bytesToBase64, bytesToHex, hexToBytes, sha256Bytes, sha256Hex } from '../utils/sha256';

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS), FIPS 180-4 SHA-256 digests,
 * in-toto Statement v1 / SLSA VSA readiness certificates, and RFC 9162
 * Certificate Transparency Merkle tree proofs (inclusion & consistency) +
 * C2SP tlog-checkpoint v1.1.0 formatting.
 */

export const GENESIS_HASH = '0'.repeat(64);
export const CHECKPOINT_ORIGIN = 'release-gatekeeper.atlassian-forge/audit/v1';

/** Reject lone UTF-16 surrogates, which are invalid I-JSON / RFC 8785 strings. */
function assertValidUnicode(value: string): void {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      throw new Error('Cannot canonicalize string with unpaired high surrogate');
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error('Cannot canonicalize string with unpaired low surrogate');
    }
  }
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS).
 * Keys are ordered by UTF-16 code units; numbers use ECMAScript serialization
 * with -0 normalized to 0; NaN, Infinity and lone surrogates are rejected.
 */
export function canonicalizeJcs(value: unknown): string {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new Error('RFC 8785 JCS forbids NaN and Infinity');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (type === 'string') {
    assertValidUnicode(value as string);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalizeJcs(item))).join(',')}]`;
  }
  if (type === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const key of keys) {
      assertValidUnicode(key);
      parts.push(`${JSON.stringify(key)}:${canonicalizeJcs(record[key])}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new Error(`Unsupported value type for RFC 8785 JCS: ${type}`);
}

export function jcsSha256(value: unknown): string {
  return sha256Hex(canonicalizeJcs(value));
}

// ---------------------------------------------------------------------------
// RFC 9162 Merkle Transparency Tree (Leaf, Node, Root, Inclusion, Consistency)
// ---------------------------------------------------------------------------

function concatBytes(prefix: number, ...chunks: Uint8Array[]): Uint8Array {
  const total = 1 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  out[0] = prefix;
  let offset = 1;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** Largest power of 2 strictly less than n (n >= 2). */
function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k << 1 < n) k <<= 1;
  return k;
}

/** RFC 9162 §2.1.1: MTH({d(0)}) = SHA-256(0x00 || d(0)). */
export function merkleLeafHash(entry: unknown): string {
  const encoded = new TextEncoder().encode(canonicalizeJcs(entry));
  return bytesToHex(sha256Bytes(concatBytes(0x00, encoded)));
}

/** RFC 9162 §2.1.1: node hash = SHA-256(0x01 || left || right). */
function merkleNodeHashBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256Bytes(concatBytes(0x01, left, right));
}

function merkleTreeHashBytes(leaves: Uint8Array[]): Uint8Array {
  const n = leaves.length;
  if (n === 0) return sha256Bytes(new Uint8Array(0));
  if (n === 1) return leaves[0] as Uint8Array;
  const k = largestPowerOfTwoLessThan(n);
  return merkleNodeHashBytes(merkleTreeHashBytes(leaves.slice(0, k)), merkleTreeHashBytes(leaves.slice(k)));
}

/** RFC 9162 §2.1.1 Merkle Tree Hash over hex leaf hashes. */
export function merkleTreeHash(leafHashes: string[]): string {
  return bytesToHex(merkleTreeHashBytes(leafHashes.map(hexToBytes)));
}

function inclusionPathBytes(index: number, leaves: Uint8Array[]): Uint8Array[] {
  const n = leaves.length;
  if (n <= 1) return [];
  const k = largestPowerOfTwoLessThan(n);
  if (index < k) {
    return [...inclusionPathBytes(index, leaves.slice(0, k)), merkleTreeHashBytes(leaves.slice(k))];
  }
  return [...inclusionPathBytes(index - k, leaves.slice(k)), merkleTreeHashBytes(leaves.slice(0, k))];
}

/** RFC 9162 §2.1.3.1 inclusion proof for 0-based `leafIndex` in `leafHashes`. */
export function buildInclusionProof(leafHashes: string[], leafIndex: number): string[] {
  if (leafIndex < 0 || leafIndex >= leafHashes.length) {
    throw new Error('leafIndex out of bounds');
  }
  return inclusionPathBytes(leafIndex, leafHashes.map(hexToBytes)).map(bytesToHex);
}

/** RFC 9162 §2.1.3.2 inclusion proof verification. */
export function verifyInclusionProof(
  leafHashHex: string,
  leafIndex: number,
  treeSize: number,
  proofHex: string[],
  expectedRootHex: string,
): boolean {
  if (treeSize <= 0 || leafIndex < 0 || leafIndex >= treeSize) return false;
  let fn = leafIndex;
  let sn = treeSize - 1;
  let r = hexToBytes(leafHashHex);
  for (const hex of proofHex) {
    if (sn === 0) return false;
    const p = hexToBytes(hex);
    if ((fn & 1) === 1 || fn === sn) {
      r = merkleNodeHashBytes(p, r);
      while (fn !== 0 && (fn & 1) === 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      r = merkleNodeHashBytes(r, p);
    }
    fn >>= 1;
    sn >>= 1;
  }
  return sn === 0 && equalBytes(r, hexToBytes(expectedRootHex));
}

function consistencySubproofBytes(m: number, leaves: Uint8Array[], complete: boolean): Uint8Array[] {
  const n = leaves.length;
  if (m === n) return complete ? [] : [merkleTreeHashBytes(leaves)];
  const k = largestPowerOfTwoLessThan(n);
  if (m <= k) {
    return [...consistencySubproofBytes(m, leaves.slice(0, k), complete), merkleTreeHashBytes(leaves.slice(k))];
  }
  return [...consistencySubproofBytes(m - k, leaves.slice(k), false), merkleTreeHashBytes(leaves.slice(0, k))];
}

/** RFC 9162 §2.1.4.1 consistency proof between tree sizes `firstSize` <= `secondSize`. */
export function buildConsistencyProof(leafHashes: string[], firstSize: number, secondSize: number): string[] {
  if (firstSize < 0 || secondSize < firstSize || secondSize > leafHashes.length) {
    throw new Error('Invalid tree sizes for consistency proof');
  }
  if (firstSize === 0 || firstSize === secondSize) return [];
  return consistencySubproofBytes(firstSize, leafHashes.slice(0, secondSize).map(hexToBytes), true).map(bytesToHex);
}

const isPowerOfTwo = (n: number): boolean => n > 0 && (n & (n - 1)) === 0;

/** RFC 9162 §2.1.4.2 consistency proof verification. */
export function verifyConsistencyProof(
  firstSize: number,
  secondSize: number,
  firstRootHex: string,
  secondRootHex: string,
  proofHex: string[],
): boolean {
  if (firstSize < 0 || secondSize < firstSize) return false;
  if (firstSize === 0) return proofHex.length === 0;
  if (firstSize === secondSize) {
    return proofHex.length === 0 && equalBytes(hexToBytes(firstRootHex), hexToBytes(secondRootHex));
  }
  const nodes = isPowerOfTwo(firstSize)
    ? [hexToBytes(firstRootHex), ...proofHex.map(hexToBytes)]
    : proofHex.map(hexToBytes);
  if (nodes.length === 0) return false;

  let fn = firstSize - 1;
  let sn = secondSize - 1;
  while ((fn & 1) === 1) {
    fn >>= 1;
    sn >>= 1;
  }

  let fr = nodes[0] as Uint8Array;
  let sr = nodes[0] as Uint8Array;

  for (let i = 1; i < nodes.length; i++) {
    if (sn === 0) return false;
    const c = nodes[i] as Uint8Array;
    if ((fn & 1) === 1 || fn === sn) {
      fr = merkleNodeHashBytes(c, fr);
      sr = merkleNodeHashBytes(c, sr);
      while (fn !== 0 && (fn & 1) === 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      sr = merkleNodeHashBytes(sr, c);
    }
    fn >>= 1;
    sn >>= 1;
  }

  return sn === 0 && equalBytes(fr, hexToBytes(firstRootHex)) && equalBytes(sr, hexToBytes(secondRootHex));
}

/** C2SP tlog-checkpoint v1.1.0 unsigned body (pull-witnessable without app egress). */
export function formatC2spCheckpoint(origin: string, treeSize: number, rootHashHex: string): string {
  return `${origin}\n${treeSize}\n${bytesToBase64(hexToBytes(rootHashHex))}\n`;
}

// ---------------------------------------------------------------------------
// in-toto Statement v1 + SLSA Verification Summary Attestation (VSA)
// ---------------------------------------------------------------------------

export interface CertificateBuildInput {
  assessment: Pick<
    ReleaseAssessment,
    | 'assessmentId'
    | 'engineVersion'
    | 'policyVersion'
    | 'schemaVersion'
    | 'mode'
    | 'release'
    | 'assessedAt'
    | 'score'
    | 'readiness'
    | 'confidence'
    | 'coverage'
    | 'gatingFingerprints'
  >;
  evidenceSha256: string;
  policy: ScoringPolicy;
  evidential: EvidentialBounds;
  graph: GraphBlastAnalysis;
  recourse: OptimalRecourse;
}

export function buildReadinessCertificate(input: CertificateBuildInput): {
  certificate: ReadinessCertificate;
  certificateDigest: string;
} {
  const { assessment, evidenceSha256, policy, evidential, graph, recourse } = input;
  const verificationResult: ReadinessCertificate['predicate']['verificationResult'] =
    assessment.readiness.status === 'NO_GO'
      ? 'FAILED'
      : assessment.readiness.status === 'NEEDS_INVESTIGATION'
        ? 'INDETERMINATE'
        : 'PASSED';

  const policyDigest = jcsSha256(policy);
  const certificate: ReadinessCertificate = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [
      {
        name: `jira-release://${assessment.release.projectKey}/${assessment.release.id}/${encodeURIComponent(assessment.release.name)}`,
        digest: { sha256: evidenceSha256 },
      },
    ],
    predicateType: 'https://slsa.dev/verification_summary/v1',
    predicate: {
      verifier: {
        id: 'urn:atlassian-forge:blast-radius-release-gatekeeper',
        version: {
          engine: assessment.engineVersion,
          schema: String(assessment.schemaVersion),
        },
      },
      timeVerified: assessment.assessedAt,
      policy: {
        uri: `urn:release-gatekeeper:policy:${policy.version}`,
        digest: { sha256: policyDigest },
      },
      verificationResult,
      releaseGatekeeper: {
        assessmentId: assessment.assessmentId,
        mode: assessment.mode,
        readinessStatus: assessment.readiness.status,
        riskScore: assessment.score,
        riskInterval: [evidential.verifiedFloor, evidential.plausibleCeiling],
        confidencePercent: assessment.confidence.score,
        coveragePercent: assessment.coverage.percent,
        gatingCount: assessment.gatingFingerprints.length,
        graphDigest: graph.graphDigest,
        recourseReachableToGo: recourse.toGo.reachable,
      },
    },
  };
  return { certificate, certificateDigest: jcsSha256(certificate) };
}

// ---------------------------------------------------------------------------
// Hash-Chained + Merkle-Verified Decision Audit Records
// ---------------------------------------------------------------------------

export interface DecisionLeafPayload {
  sequence: number;
  mode: DecisionRecord['mode'];
  projectKey: string;
  releaseId: string;
  releaseName: string;
  decision: DecisionRecord['decision'];
  justification: string;
  decidedAt: string;
  channel: DecisionRecord['channel'];
  actor: DecisionRecord['actor'];
  assessment: AssessmentSummary;
  overridesRecommendation: boolean;
  certificateDigest?: string;
  previousHash: string;
}

export function decisionLeafPayload(
  record: Omit<DecisionRecord, 'id' | 'leafHash' | 'merkleRoot'>,
  previousHash: string,
): DecisionLeafPayload {
  return {
    sequence: record.sequence,
    mode: record.mode,
    projectKey: record.projectKey,
    releaseId: record.releaseId,
    releaseName: record.releaseName,
    decision: record.decision,
    justification: record.justification,
    decidedAt: record.decidedAt,
    channel: record.channel,
    actor: record.actor,
    assessment: record.assessment,
    overridesRecommendation: record.overridesRecommendation,
    certificateDigest: record.certificateDigest,
    previousHash,
  };
}

export function computeDecisionLeafHash(
  record: Omit<DecisionRecord, 'id' | 'leafHash' | 'merkleRoot'>,
  previousHash: string,
): string {
  return merkleLeafHash(decisionLeafPayload(record, previousHash));
}

/**
 * Verify an append-only decision trail for a release (accepts either oldest-first
 * or newest-first input). Recomputes every leaf hash, previous-hash link and
 * RFC 9162 Merkle root from scratch.
 */
export function verifyAuditTrail(records: DecisionRecord[], origin = CHECKPOINT_ORIGIN): AuditVerification {
  const ordered = [...records].sort((a, b) => a.sequence - b.sequence);
  const violations: string[] = [];
  const leaves: string[] = [];
  let legacyUnchainedCount = 0;
  let expectedPrevious = GENESIS_HASH;

  for (let idx = 0; idx < ordered.length; idx++) {
    const rec = ordered[idx] as DecisionRecord;
    const expectedSeq = idx + 1;
    if (rec.sequence !== expectedSeq) {
      violations.push(`Entry at position ${idx + 1} has sequence #${rec.sequence} (expected #${expectedSeq}).`);
    }
    if (!rec.leafHash || !rec.previousHash || !rec.merkleRoot) {
      legacyUnchainedCount += 1;
      const syntheticLeaf = computeDecisionLeafHash(rec, expectedPrevious);
      leaves.push(syntheticLeaf);
      expectedPrevious = syntheticLeaf;
      continue;
    }
    if (rec.previousHash !== expectedPrevious) {
      violations.push(`Entry #${rec.sequence} previousHash mismatch (chain link broken).`);
    }
    const recomputedLeaf = computeDecisionLeafHash(rec, rec.previousHash);
    if (recomputedLeaf !== rec.leafHash) {
      violations.push(`Entry #${rec.sequence} leafHash does not match its canonical RFC 8785 payload.`);
    }
    leaves.push(recomputedLeaf);
    const recomputedRoot = merkleTreeHash(leaves);
    if (recomputedRoot !== rec.merkleRoot) {
      violations.push(`Entry #${rec.sequence} RFC 9162 Merkle root mismatch.`);
    }
    expectedPrevious = rec.leafHash;
  }

  const root = merkleTreeHash(leaves);
  return {
    valid: violations.length === 0,
    checkedCount: ordered.length,
    legacyUnchainedCount,
    merkleRoot: root,
    checkpoint: formatC2spCheckpoint(origin, leaves.length, root),
    violations,
    trustModelNote:
      'Tamper-evident to Jira users, tenant admins and AI agents via RFC 9162 Merkle proofs. Because Runs on Atlassian forbids external egress, external CI/auditor witnessing of checkpoints closes the storage-operator trust gap.',
  };
}

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { assessRelease, summarizeAssessment } from '../../src/core/assessment';
import { DEFAULT_POLICY } from '../../src/core/policy';
import {
  buildConsistencyProof,
  buildInclusionProof,
  canonicalizeJcs,
  CHECKPOINT_ORIGIN,
  formatC2spCheckpoint,
  merkleLeafHash,
  merkleTreeHash,
  verifyAuditTrail,
  verifyConsistencyProof,
  verifyInclusionProof,
} from '../../src/core/transparency';
import { DecisionRepository } from '../../src/storage/decisions';
import { MemoryKeyValueStore } from '../../src/storage/kv';
import { sha256Hex } from '../../src/utils/sha256';
import { healthyContext, NOW } from '../fixtures/context';

describe('portable FIPS 180-4 SHA-256', () => {
  it('matches node:crypto SHA-256 bit-for-bit across NIST and boundary payloads', () => {
    const inputs = ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'Release Gatekeeper 🚀 Δ', 'x'.repeat(4097)];
    for (const input of inputs) {
      const expected = createHash('sha256').update(input, 'utf8').digest('hex');
      expect(sha256Hex(input)).toBe(expected);
    }
  });
});

describe('RFC 8785 JSON Canonicalization Scheme (JCS)', () => {
  it('sorts keys by UTF-16 code units, normalizes -0, and strips undefined', () => {
    expect(canonicalizeJcs({ b: -0, a: 1, c: undefined, '\u0080': true, '\u20ac': '€' })).toBe(
      '{"a":1,"b":0,"\u0080":true,"\u20ac":"€"}',
    );
  });

  it('rejects non-finite numbers and lone UTF-16 surrogates', () => {
    expect(() => canonicalizeJcs(Number.NaN)).toThrow(/RFC 8785/);
    expect(() => canonicalizeJcs(Number.POSITIVE_INFINITY)).toThrow(/RFC 8785/);
    expect(() => canonicalizeJcs('\ud800')).toThrow(/surrogate/);
    expect(() => canonicalizeJcs('\udc00')).toThrow(/surrogate/);
  });
});

describe('RFC 9162 Merkle transparency proofs & C2SP checkpoints', () => {
  const leaves = Array.from({ length: 17 }, (_, i) => merkleLeafHash({ seq: i + 1, decision: i % 2 === 0 ? 'GO' : 'NO_GO' }));

  it('verifies every inclusion proof for tree sizes 1..17 and rejects tampered proofs', () => {
    for (let size = 1; size <= leaves.length; size++) {
      const slice = leaves.slice(0, size);
      const root = merkleTreeHash(slice);
      for (let idx = 0; idx < size; idx++) {
        const proof = buildInclusionProof(slice, idx);
        expect(verifyInclusionProof(slice[idx]!, idx, size, proof, root)).toBe(true);
        // Tampering with the leaf hash fails verification.
        const flipped = `${slice[idx]!.slice(0, -1)}${slice[idx]!.endsWith('0') ? '1' : '0'}`;
        expect(verifyInclusionProof(flipped, idx, size, proof, root)).toBe(false);
      }
    }
  });

  it('verifies every consistency proof for 1 <= m <= n <= 12 and rejects altered history', () => {
    for (let second = 1; second <= 12; second++) {
      const secondSlice = leaves.slice(0, second);
      const secondRoot = merkleTreeHash(secondSlice);
      for (let first = 1; first <= second; first++) {
        const firstRoot = merkleTreeHash(leaves.slice(0, first));
        const proof = buildConsistencyProof(secondSlice, first, second);
        expect(verifyConsistencyProof(first, second, firstRoot, secondRoot, proof)).toBe(true);
        if (first < second) {
          const fakeFirstRoot = `${firstRoot.slice(0, -1)}${firstRoot.endsWith('0') ? '1' : '0'}`;
          expect(verifyConsistencyProof(first, second, fakeFirstRoot, secondRoot, proof)).toBe(false);
        }
      }
    }
  });

  it('formats C2SP tlog-checkpoint v1.1.0 three-line body', () => {
    const root = merkleTreeHash(leaves.slice(0, 3));
    const cp = formatC2spCheckpoint(CHECKPOINT_ORIGIN, 3, root);
    const lines = cp.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(CHECKPOINT_ORIGIN);
    expect(lines[1]).toBe('3');
    expect(Buffer.from(lines[2]!, 'base64').toString('hex')).toBe(root);
  });
});

describe('hash-chained decision audit & offline verifier', () => {
  it('chains decisions with RFC 9162 Merkle roots and detects tampering', async () => {
    const store = new MemoryKeyValueStore();
    const repo = new DecisionRepository(store);
    const assessed = assessRelease(healthyContext(), { now: NOW, policy: DEFAULT_POLICY });
    const summary = summarizeAssessment(assessed);
    const base = {
      mode: 'live' as const,
      projectKey: 'REL',
      releaseId: '10001',
      releaseName: 'v1.0.0',
      decidedAt: NOW.toISOString(),
      channel: 'jira-ui' as const,
      actor: { accountId: 'acc-1', displayName: 'Dana' },
      assessment: summary,
      overridesRecommendation: false,
      certificateDigest: assessed.certificateDigest,
    };

    const d1 = await repo.append({ ...base, decision: 'NO_GO', justification: 'Holding until smoke test passes.' });
    const d2 = await repo.append({ ...base, decision: 'GO', justification: 'Smoke test passed and approved.' });
    expect(d1.leafHash).toMatch(/^[0-9a-f]{64}$/);
    expect(d2.previousHash).toBe(d1.leafHash);

    const list = await repo.list('live', 'REL', '10001');
    const verified = verifyAuditTrail(list);
    expect(verified.valid).toBe(true);
    expect(verified.checkedCount).toBe(2);
    expect(verified.merkleRoot).toBe(d2.merkleRoot);

    // Tamper with entry #1 justification after commit
    const tampered = list.map((d) => (d.sequence === 1 ? { ...d, justification: 'Altered history!' } : d));
    const failed = verifyAuditTrail(tampered);
    expect(failed.valid).toBe(false);
    expect(failed.violations.some((v) => v.includes('leafHash'))).toBe(true);

    // Independently verify with scripts/verify-certificate.mjs (which uses node:crypto)
    const dir = mkdtempSync(join(tmpdir(), 'rg-verify-'));
    try {
      const validFile = join(dir, 'valid.json');
      writeFileSync(
        validFile,
        JSON.stringify({
          certificate: assessed.certificate,
          certificateDigest: assessed.certificateDigest,
          merkleRoot: verified.merkleRoot,
          decisions: list,
        }),
      );
      const out = execFileSync(process.execPath, ['scripts/verify-certificate.mjs', validFile], { encoding: 'utf8' });
      expect(out).toContain('Verification PASSED');

      const badFile = join(dir, 'tampered.json');
      writeFileSync(
        badFile,
        JSON.stringify({
          certificate: assessed.certificate,
          certificateDigest: assessed.certificateDigest,
          merkleRoot: verified.merkleRoot,
          decisions: tampered,
        }),
      );
      expect(() => execFileSync(process.execPath, ['scripts/verify-certificate.mjs', badFile], { stdio: 'pipe' })).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

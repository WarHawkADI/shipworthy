#!/usr/bin/env node
/**
 * Standalone zero-dependency offline verifier for Release Gatekeeper
 * in-toto/SLSA VSA certificates and RFC 9162 Merkle decision trails.
 *
 * Uses only Node's built-in `node:crypto` (independent from the app's own
 * portable SHA-256 implementation) so auditors can cross-verify exports offline.
 *
 * Usage:
 *   node scripts/verify-certificate.mjs <path-to-bundle.json>
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function assertValidUnicode(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      throw new Error('Invalid unpaired high surrogate');
    }
    if (code >= 0xdc00 && code <= 0xdfff) throw new Error('Invalid unpaired low surrogate');
  }
}

function canonicalizeJcs(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new Error('RFC 8785 forbids NaN and Infinity');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (type === 'string') {
    assertValidUnicode(value);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? 'null' : canonicalizeJcs(v))).join(',')}]`;
  }
  if (type === 'object') {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(value[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported JCS type: ${type}`);
}

const sha256 = (buf) => createHash('sha256').update(buf).digest();
const leafHash = (entry) => sha256(Buffer.concat([Buffer.from([0x00]), Buffer.from(canonicalizeJcs(entry), 'utf8')])).toString('hex');
const nodeHash = (l, r) => sha256(Buffer.concat([Buffer.from([0x01]), l, r]));

function largestPowerOfTwoLessThan(n) {
  let k = 1;
  while (k << 1 < n) k <<= 1;
  return k;
}

function merkleRoot(hexLeaves) {
  const bufs = hexLeaves.map((h) => Buffer.from(h, 'hex'));
  const mth = (slice) => {
    if (slice.length === 0) return sha256(Buffer.alloc(0));
    if (slice.length === 1) return slice[0];
    const k = largestPowerOfTwoLessThan(slice.length);
    return nodeHash(mth(slice.slice(0, k)), mth(slice.slice(k)));
  };
  return mth(bufs).toString('hex');
}

function verifyBundle(bundle) {
  const errors = [];
  if (bundle.certificate) {
    const digest = sha256(Buffer.from(canonicalizeJcs(bundle.certificate), 'utf8')).toString('hex');
    if (bundle.certificateDigest && digest !== bundle.certificateDigest) {
      errors.push(`Certificate digest mismatch: computed ${digest}, expected ${bundle.certificateDigest}`);
    }
  }
  if (Array.isArray(bundle.decisions)) {
    const ordered = [...bundle.decisions].sort((a, b) => a.sequence - b.sequence);
    const leaves = [];
    let prev = '0'.repeat(64);
    for (let i = 0; i < ordered.length; i++) {
      const d = ordered[i];
      if (d.sequence !== i + 1) errors.push(`Non-contiguous sequence #${d.sequence} at index ${i}`);
      if (d.previousHash !== prev) errors.push(`Broken chain link at #${d.sequence}`);
      const payload = {
        sequence: d.sequence,
        mode: d.mode,
        projectKey: d.projectKey,
        releaseId: d.releaseId,
        releaseName: d.releaseName,
        decision: d.decision,
        justification: d.justification,
        decidedAt: d.decidedAt,
        channel: d.channel,
        actor: d.actor,
        assessment: d.assessment,
        overridesRecommendation: d.overridesRecommendation,
        certificateDigest: d.certificateDigest,
        previousHash: d.previousHash,
      };
      const computedLeaf = leafHash(payload);
      if (d.leafHash && computedLeaf !== d.leafHash) errors.push(`Leaf hash mismatch at #${d.sequence}`);
      leaves.push(computedLeaf);
      const computedRoot = merkleRoot(leaves);
      if (d.merkleRoot && computedRoot !== d.merkleRoot) errors.push(`RFC 9162 Merkle root mismatch at #${d.sequence}`);
      prev = computedLeaf;
    }
    const finalRoot = merkleRoot(leaves);
    if (bundle.merkleRoot && finalRoot !== bundle.merkleRoot) {
      errors.push(`Top-level Merkle root mismatch: computed ${finalRoot}, expected ${bundle.merkleRoot}`);
    }
  }
  return errors;
}

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/verify-certificate.mjs <bundle.json>');
  process.exit(2);
}

const bundle = JSON.parse(readFileSync(file, 'utf8'));
const errors = verifyBundle(bundle);
if (errors.length > 0) {
  console.error(`Verification FAILED (${errors.length} error(s)):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('Verification PASSED: RFC 8785 JCS digest and RFC 9162 Merkle chain verified with node:crypto.');

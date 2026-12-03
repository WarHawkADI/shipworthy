#!/usr/bin/env node
/**
 * Lightweight security gate run in CI and before deployment:
 *  - no credentials or private keys committed to source
 *  - no external egress, remotes or Forge Remote endpoints (Runs on Atlassian friendly)
 *  - product data is read as the user (asUser), never with app-level credentials
 *  - no dynamic code execution or raw HTML injection in the UI
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const root = process.cwd();
const IGNORED_DIRS = new Set(['node_modules', '.git', '.tools', 'build', '.preview-build', 'coverage', '.forge']);
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.html', '.css', '.env', '']);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (IGNORED_DIRS.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path, out);
    else if (TEXT_EXT.has(extname(name)) && st.size < 2_000_000 && name !== 'package-lock.json') out.push(path);
  }
  return out;
}

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/ATATT3[A-Za-z0-9_\-=]{20,}/, 'Atlassian API token'],
  [/ATCTT3[A-Za-z0-9_\-=]{20,}/, 'Atlassian token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'GitHub token'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bsk-[A-Za-z0-9]{32,}\b/, 'API secret key'],
  [/(api[_-]?token|password|secret)\s*[:=]\s*['"][^'"\s]{12,}['"]/i, 'hard-coded credential'],
];

const problems = [];
const files = walk(root);
for (const file of files) {
  // Forward slashes on every OS, so the path rules below also apply on Windows.
  const rel = relative(root, file).split(sep).join('/');
  if (rel === 'scripts/security-scan.mjs') continue;
  const text = readFileSync(file, 'utf8');
  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(text)) problems.push(`${rel}: possible ${label}`);
  }
  if (rel.startsWith('src/') && !rel.startsWith('src/storage/')) {
    if (/\basApp\s*\(/.test(text)) problems.push(`${rel}: product data must be read with asUser(), not asApp()`);
    if (/\beval\s*\(|new Function\s*\(/.test(text)) problems.push(`${rel}: dynamic code execution`);
  }
  if (rel.startsWith('static/gatekeeper/src/')) {
    if (/dangerouslySetInnerHTML|innerHTML\s*=/.test(text)) problems.push(`${rel}: raw HTML injection`);
    if (/\beval\s*\(|new Function\s*\(/.test(text)) problems.push(`${rel}: dynamic code execution`);
  }
}

const manifest = readFileSync(join(root, 'manifest.yml'), 'utf8');
if (/^\s*external\s*:/m.test(manifest)) problems.push('manifest.yml: declares external egress');
if (/^remotes\s*:/m.test(manifest) || /^\s*endpoint\s*:/m.test(manifest)) problems.push('manifest.yml: declares remotes or Forge Remote endpoints');
if (/^\s*-\s*(write|delete|manage):/m.test(manifest)) problems.push('manifest.yml: requests write/delete/manage product scopes; the app is read-only');

if (problems.length > 0) {
  console.error(`Security scan failed (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Security scan passed: ${files.length} files checked, no secrets, read-only scopes, no egress, user-scoped product access.`);

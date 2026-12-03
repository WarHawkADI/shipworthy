#!/usr/bin/env node
/**
 * Deployment preflight: checks everything `forge deploy` and a judge installation depend on,
 * and prints the exact command that fixes each problem. Read-only: it changes nothing.
 *
 *   npm run preflight
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const root = process.cwd();
const results = [];
const check = (ok, label, fix) => results.push({ ok, label, fix });
const warn = (label, fix) => results.push({ ok: 'warn', label, fix });

/** True when `version` satisfies a range made of `^x.y.z` and `>=x.y.z` alternatives joined by `||`. */
function satisfies(version, range) {
  const parse = (v) => v.replace(/^v/, '').split('.').map(Number);
  const [major, minor, patch] = parse(version);
  const atLeast = (min) => major !== min[0] ? major > min[0] : minor !== min[1] ? minor > min[1] : patch >= min[2];
  return range.split('||').some((part) => {
    const p = part.trim();
    if (p.startsWith('^')) {
      const min = parse(p.slice(1));
      return major === min[0] && atLeast(min);
    }
    if (p.startsWith('>=')) return atLeast(parse(p.slice(2)));
    return false;
  });
}

// 1. Node version required by the Forge CLI.
const cliPackage = require('@forge/cli/package.json');
const cliRange = cliPackage.engines?.node ?? '>=22';
const nodeOk = satisfies(process.version, cliRange);
check(
  nodeOk,
  `Node ${process.version} can run Forge CLI ${cliPackage.version} (needs ${cliRange})`,
  'Install Node 24 LTS or the latest Node 22 from https://nodejs.org (Windows: winget upgrade OpenJS.NodeJS.LTS), then npm ci.',
);

// 2. Registered app id.
const manifest = readFileSync(join(root, 'manifest.yml'), 'utf8');
const appId = /^\s*id:\s*(ari:cloud:ecosystem::app\/[0-9a-f-]{36})\s*$/m.exec(manifest)?.[1];
const placeholder = !appId || /\/0{8}-0{4}-0{4}-0{4}-0{12}$/.test(appId);
check(!placeholder, placeholder ? 'manifest.yml still has the placeholder app id' : `App registered: ${appId}`, 'npx forge register "Shipworthy"  (writes the real app id into manifest.yml)');

// 3. Custom UI build present (the resource path in manifest.yml).
const built = existsSync(join(root, 'static', 'gatekeeper', 'build', 'index.html'));
check(built, built ? 'Custom UI is built (static/gatekeeper/build)' : 'Custom UI has not been built', 'npm run build');

// 4. Forge login (only checkable when the CLI can run).
if (nodeOk) {
  try {
    const out = execFileSync(process.execPath, [join(dirname(require.resolve('@forge/cli/package.json')), 'out', 'bin', 'cli.js'), 'whoami'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    check(true, `Logged in to Forge (${out.trim().split('\n').pop()})`, '');
  } catch {
    check(false, 'Not logged in to the Forge CLI', 'npx forge login  (use an API token from https://id.atlassian.com/manage-profile/security/api-tokens)');
  }
} else {
  warn('Forge login not checked (the CLI cannot run on this Node version)', 'Fix the Node version first.');
}

// 5. Optional Teamwork Graph persisted queries (vulnerabilities and builds).
warn(
  'Vulnerability and build evidence needs persisted Teamwork Graph queries (optional)',
  'npm run twg:queries, register them, then npx forge variables set -e production TWG_QUERY_KEY_VULNERABILITIES <key> (and TWG_QUERY_KEY_BUILDS)',
);

// 6. Dates that matter for the submission.
const now = new Date();
const deadline = new Date('2026-12-22T20:00:00Z'); // 22 Dec 2026 12:00 PT
const rovoMetadata = new Date('2027-01-05T00:00:00Z');
const days = (d) => Math.floor((d.getTime() - now.getTime()) / 86_400_000);
warn(
  `Codegeist deadline: 22 Dec 2026, 12:00 PT (${days(deadline)} days left)`,
  'Deploy to production and create the Sharing installation link well before the deadline.',
);
warn(
  `app.rovo metadata becomes mandatory on 5 Jan 2027 (${days(rovoMetadata)} days), when judging starts`,
  'Deploy production before then. The current CLI rejects app.rovo; add it as soon as the CLI accepts it (docs/KNOWN_LIMITATIONS.md), and avoid redeploying during judging otherwise.',
);

let blockers = 0;
for (const r of results) {
  const mark = r.ok === 'warn' ? '!' : r.ok ? '✓' : '✗';
  if (r.ok === false) blockers += 1;
  console.log(`${mark} ${r.label}`);
  if (r.ok !== true && r.fix) console.log(`    → ${r.fix}`);
}
console.log(blockers === 0 ? '\nReady: npm run deploy:production' : `\n${blockers} blocker(s) to fix before deploying.`);
process.exit(blockers === 0 ? 0 : 1);

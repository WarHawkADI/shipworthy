#!/usr/bin/env node
/**
 * Registers the Teamwork Graph persisted Cypher queries used for vulnerability
 * and build evidence, then prints the `forge variables set` commands to enable them.
 *
 * Docs: https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/
 *
 * Usage:
 *   npm run twg:queries                   # print the Cypher to register in TWG Labs (recommended)
 *   ATLASSIAN_SITE=acme.atlassian.net ATLASSIAN_EMAIL=you@acme.com ATLASSIAN_API_TOKEN=... \
 *   FORGE_APP_ID=ari:cloud:ecosystem::app/<uuid> npm run twg:register
 *
 * Registration requires that you are a contributor on the Forge app. Credentials are read
 * from environment variables only and are never written to disk.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const queries = JSON.parse(
  readFileSync(fileURLToPath(new URL('../src/integrations/teamwork-graph/persisted-queries.json', import.meta.url)), 'utf8'),
);

const printOnly = process.argv.includes('--print');
const { ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN, FORGE_APP_ID } = process.env;

function printQueries() {
  console.log('Register these queries in TWG Labs (https://teamwork-graph.atlassian.com/query-builder) for your app:\n');
  for (const [key, q] of Object.entries(queries)) {
    console.log(`# ${key} → set ${q.envVar}`);
    console.log(`name:   ${q.name}`);
    console.log(`cypher: ${q.cypher}`);
    console.log(`params: ${JSON.stringify(q.paramsSchema)}\n`);
  }
  console.log('Then run: forge variables set --environment <env> <ENV_VAR> <queryKey> && forge deploy');
}

if (printOnly) {
  printQueries();
  process.exit(0);
}

const missing = ['ATLASSIAN_SITE', 'ATLASSIAN_EMAIL', 'ATLASSIAN_API_TOKEN', 'FORGE_APP_ID'].filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`Missing environment variables: ${missing.join(', ')}\n`);
  printQueries();
  process.exit(1);
}
if (!/^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/.test(FORGE_APP_ID)) {
  console.error('FORGE_APP_ID must look like ari:cloud:ecosystem::app/<uuid> (see app.id in manifest.yml).');
  process.exit(1);
}
const site = ATLASSIAN_SITE.replace(/^https?:\/\//, '').replace(/\/+$/, '');
if (!/^[a-z0-9-]+\.atlassian\.net$/i.test(site)) {
  console.error('ATLASSIAN_SITE must be your site host, for example acme.atlassian.net');
  process.exit(1);
}

const auth = Buffer.from(`${ATLASSIAN_EMAIL}:${ATLASSIAN_API_TOKEN}`).toString('base64');
const commands = [];
for (const [key, q] of Object.entries(queries)) {
  const response = await fetch(`https://${site}/gateway/api/twg/cypher-queries`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ appId: FORGE_APP_ID, name: q.name, cypher: q.cypher, paramsSchema: q.paramsSchema }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = body?.errors?.[0];
    console.error(`✗ ${key}: HTTP ${response.status} ${error?.code ?? ''} ${error?.message ?? ''}`.trim());
    console.error('  If this endpoint does not accept API tokens on your site, register the query in TWG Labs instead (npm run twg:queries).');
    continue;
  }
  console.log(`✓ ${key}: queryKey ${body.queryKey} (status ${body.status}, version ${body.version})`);
  commands.push(`forge variables set --environment development ${q.envVar} ${body.queryKey}`);
}
if (commands.length > 0) {
  console.log('\nAllow about a minute for propagation, then run:');
  for (const c of commands) console.log(`  ${c}`);
  console.log('  forge deploy');
}

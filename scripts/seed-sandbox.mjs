#!/usr/bin/env node
/**
 * OPTIONAL: seeds a real Jira project (and optionally a Confluence space) with a small
 * sandbox so the *live* data path can be exercised end to end. Run it only against a
 * sandbox project you administer. It never deletes existing data.
 *
 *   ATLASSIAN_SITE=acme.atlassian.net ATLASSIAN_EMAIL=you@acme.com ATLASSIAN_API_TOKEN=... \
 *   SEED_PROJECT_KEY=SBX [SEED_CONFLUENCE_SPACE_KEY=OPS] node scripts/seed-sandbox.mjs --apply
 *
 * Without --apply the script only prints the plan (dry run). Versions and components are
 * reused if they exist, but work items are created on every --apply run, so run it once.
 *
 * Creates: versions "v3.0.0 sandbox" (risky) and "v3.1.0 sandbox" (ready), components
 * checkout-api (lead = you) and inventory-service (no lead), work items with fix versions,
 * two open blocking work items linked with "Blocks", and a fresh runbook page for checkout-api.
 * Pull requests, deployments and vulnerabilities come from connected tools via Teamwork Graph
 * and cannot be seeded here.
 */
const apply = process.argv.includes('--apply');
const { ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN, SEED_PROJECT_KEY, SEED_CONFLUENCE_SPACE_KEY } = process.env;

const missing = ['ATLASSIAN_SITE', 'ATLASSIAN_EMAIL', 'ATLASSIAN_API_TOKEN', 'SEED_PROJECT_KEY'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}
const site = ATLASSIAN_SITE.replace(/^https?:\/\//, '').replace(/\/+$/, '');
if (!/^[a-z0-9-]+\.atlassian\.net$/i.test(site)) throw new Error('ATLASSIAN_SITE must look like acme.atlassian.net');
if (!/^[A-Z][A-Z0-9_]+$/.test(SEED_PROJECT_KEY)) throw new Error('SEED_PROJECT_KEY must be a Jira project key');

const base = `https://${site}`;
const auth = `Basic ${Buffer.from(`${ATLASSIAN_EMAIL}:${ATLASSIAN_API_TOKEN}`).toString('base64')}`;
const TAG = '[RG sandbox]';

async function call(method, path, body) {
  if (!apply && method !== 'GET') {
    console.log(`  (dry run) ${method} ${path}${body ? ` ${JSON.stringify(body).slice(0, 140)}` : ''}`);
    return { dryRun: true };
  }
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

const daysFromNow = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

async function main() {
  console.log(`${apply ? 'Seeding' : 'Dry run for'} ${SEED_PROJECT_KEY} on ${site}`);
  const me = await call('GET', '/rest/api/3/myself');
  const project = await call('GET', `/rest/api/3/project/${SEED_PROJECT_KEY}?expand=issueTypes`);
  const issueType = project.issueTypes.find((t) => !t.subtask && /task/i.test(t.name)) ?? project.issueTypes.find((t) => !t.subtask);
  if (!issueType) throw new Error('No usable issue type in the project');

  // Versions
  const versions = await call('GET', `/rest/api/3/project/${SEED_PROJECT_KEY}/versions`);
  async function version(name, releaseDate) {
    const existing = versions.find((v) => v.name === name);
    if (existing) return existing;
    return call('POST', '/rest/api/3/version', { name, projectId: Number(project.id), releaseDate, description: `${TAG} created by Release Gatekeeper seeding` });
  }
  const risky = await version('v3.0.0 sandbox', daysFromNow(5));
  const ready = await version('v3.1.0 sandbox', daysFromNow(12));

  // Components
  const components = await call('GET', `/rest/api/3/project/${SEED_PROJECT_KEY}/components`);
  async function component(name, leadAccountId) {
    if (components.some((c) => c.name === name)) return;
    await call('POST', '/rest/api/3/component', { name, project: SEED_PROJECT_KEY, ...(leadAccountId ? { leadAccountId } : {}), description: TAG });
  }
  await component('checkout-api', me.accountId);
  await component('inventory-service');

  // Work items
  async function issue(summary, { fixVersion, componentName, done } = {}) {
    const created = await call('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: SEED_PROJECT_KEY },
        summary: `${TAG} ${summary}`,
        issuetype: { id: issueType.id },
        ...(fixVersion?.id ? { fixVersions: [{ id: fixVersion.id }] } : {}),
        ...(componentName ? { components: [{ name: componentName }] } : {}),
      },
    });
    if (done && created.key) await transitionToDone(created.key);
    return created.key ?? `${SEED_PROJECT_KEY}-?`;
  }
  async function transitionToDone(key) {
    const { transitions = [] } = await call('GET', `/rest/api/3/issue/${key}/transitions`);
    const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
    if (done) await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: done.id } });
  }
  async function block(blockerKey, blockedKey) {
    if (!apply) return call('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, outwardIssue: { key: blockerKey }, inwardIssue: { key: blockedKey } });
    await call('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, outwardIssue: { key: blockerKey }, inwardIssue: { key: blockedKey } });
    // Verify direction: the blocked issue must show the blocker as its inward ("is blocked by") issue.
    const blocked = await call('GET', `/rest/api/3/issue/${blockedKey}?fields=issuelinks`);
    const link = blocked.fields.issuelinks.find((l) => l.type?.name === 'Blocks' && (l.inwardIssue?.key === blockerKey || l.outwardIssue?.key === blockerKey));
    if (link && link.outwardIssue?.key === blockerKey) {
      console.log(`  Link direction reversed by Jira; recreating ${blockerKey} blocks ${blockedKey}`);
      await call('DELETE', `/rest/api/3/issueLink/${link.id}`);
      await call('POST', '/rest/api/3/issueLink', { type: { name: 'Blocks' }, outwardIssue: { key: blockedKey }, inwardIssue: { key: blockerKey } });
    }
  }

  const checkout = await issue('One-click checkout endpoint', { fixVersion: risky, componentName: 'checkout-api' });
  const stock = await issue('Reserve stock during checkout', { fixVersion: risky, componentName: 'inventory-service' });
  await issue('Checkout analytics events', { fixVersion: risky, componentName: 'checkout-api', done: true });
  await issue('Checkout error messages', { fixVersion: risky, componentName: 'checkout-api', done: true });
  const blocker1 = await issue('Migrate orders table to new schema');
  const blocker2 = await issue('Upgrade inventory database');
  await block(blocker1, checkout);
  await block(blocker2, stock);
  for (const s of ['Saved payment methods', 'Address autocomplete', 'Checkout accessibility fixes']) {
    await issue(s, { fixVersion: ready, componentName: 'checkout-api', done: true });
  }

  // Confluence runbook (optional)
  if (SEED_CONFLUENCE_SPACE_KEY) {
    const spaces = await call('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(SEED_CONFLUENCE_SPACE_KEY)}`);
    const space = spaces.results?.[0];
    if (!space) throw new Error(`Confluence space ${SEED_CONFLUENCE_SPACE_KEY} not found`);
    const page = await call('POST', '/wiki/api/v2/pages', {
      spaceId: space.id,
      status: 'current',
      title: `${TAG} checkout-api runbook`,
      body: { representation: 'storage', value: '<h2>Deploy</h2><p>Deploy checkout-api via the pipeline.</p><h2>Rollback</h2><p>Redeploy the previous build.</p>' },
    });
    if (page.id) await call('POST', `/wiki/rest/api/content/${page.id}/label`, [{ prefix: 'global', name: 'runbook' }]);
  }

  console.log(`\nDone. Open Release Gatekeeper in ${SEED_PROJECT_KEY}, keep "Live data" selected and assess "v3.0.0 sandbox" (expect No-Go: two open blockers, inventory-service has no owner or runbook).`);
  if (!apply) console.log('This was a dry run. Re-run with --apply to create the data.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

// Offline manifest validation using Atlassian's @forge/manifest (the validator the Forge CLI uses).
// `forge lint` additionally requires a logged-in CLI; this script works without credentials.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { validate } = require('@forge/manifest');

const manifestPath = resolve(process.argv[2] ?? 'manifest.yml');
const result = await validate(false, manifestPath);
const errors = result.errors ?? [];
for (const e of errors) {
  const where = e.reference ? ` (${e.reference})` : '';
  const line = e.line !== undefined ? ` line ${e.line}` : '';
  console.log(`${e.level ?? 'error'}${line}${where}: ${e.message}`);
}
const failures = errors.filter((e) => (e.level ?? 'error') === 'error');
console.log(result.success && failures.length === 0 ? 'Manifest is valid.' : `Manifest has ${failures.length} error(s).`);
process.exit(result.success && failures.length === 0 ? 0 : 1);

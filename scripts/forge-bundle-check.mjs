// Offline check that the backend compiles with the Forge CLI's own bundler (webpack + ts-loader),
// exactly as `forge deploy` would package it. No Atlassian credentials or network access needed.
import { createRequire } from 'node:module';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const cliDir = resolve(require.resolve('@forge/cli/package.json'), '..');
const bundlerPath = join(cliDir, 'node_modules', '@forge', 'bundler', 'out', 'index.js');
const { getNodeBundler } = await import(pathToFileURL(bundlerPath).href);

const appDirectory = process.cwd();
const stubScript = { script: '/* stub runtime wrapper for offline bundle check */', source: 'stub', version: 'stub' };
const wrapperProvider = { getNodeRuntimeWrapper: async () => stubScript, getNodeRuntimeLoader: async () => stubScript };
const configReader = { readConfig: async () => ({ app: {} }) };
const logger = { info: () => {}, debug: () => {}, warn: (m) => console.warn(m), error: (m) => console.error(m) };

const started = Date.now();
const bundler = getNodeBundler(logger, wrapperProvider, configReader);
try {
  const result = await bundler.bundle({
    appDirectory,
    entryPoints: [{ name: 'index', path: resolve(appDirectory, 'src', 'index') }],
  });
  const files = readdirSync(result.outputDir);
  const main = files.find((f) => f === 'index.cjs');
  if (!main) throw new Error(`index.cjs not produced (got: ${files.join(', ')})`);
  const size = statSync(join(result.outputDir, main)).size;
  console.log(`Forge bundle OK: ${main} ${(size / 1024).toFixed(0)} KB in ${Date.now() - started} ms`);
  console.log(`Metadata: ${result.metadata?.tsFiles ?? '?'} TS files, SDK imports: ${[...(result.metadata?.sdkImports ?? [])].join(', ')}`);
  rmSync(result.outputDir, { recursive: true, force: true });
} catch (error) {
  console.error('Forge bundle FAILED:', error?.message ?? error);
  process.exit(1);
}

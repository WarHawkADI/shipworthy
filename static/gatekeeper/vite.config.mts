import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// `--mode preview` swaps @forge/bridge for an in-browser implementation that runs the real
// engine against the synthetic demo workspace, so the UI can be developed without a Forge tunnel.
export default defineConfig(({ mode }) => ({
  root: here('.'),
  base: './',
  plugins: [react()],
  resolve: {
    alias:
      mode === 'preview'
        ? {
            '@forge/bridge': here('./src/preview/bridge-mock.ts'),
            '@forge/api': here('./src/preview/forge-api-stub.ts'),
          }
        : {},
  },
  build: {
    outDir: here('./build'),
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5173,
    fs: { allow: [here('../..')] },
  },
}));

import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'backend',
          environment: 'node',
          include: ['test/**/*.test.ts'],
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'ui',
          environment: 'jsdom',
          include: ['static/gatekeeper/src/**/*.test.tsx'],
          setupFiles: ['static/gatekeeper/src/test/setup.ts'],
        },
      },
    ],
  },
});

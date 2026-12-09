import { defineConfig } from 'vitest/config';
import LastFileSequencer from './test/e2e/last-file-sequencer.js';

export default defineConfig({
  test: {
    environment: 'node',
    // Vitest overwrites BASE_URL inside workers with Vite's own base path, so
    // the value of the caller's environment is passed in explicitly.
    env: { BASE_URL: process.env.BASE_URL ?? 'http://localhost:3000' },
    testTimeout: 30000,
    hookTimeout: 60000,
    fileParallelism: false,
    sequence: { sequencer: LastFileSequencer },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.test.ts'],
          globalSetup: ['test/e2e/global-setup.ts'],
        },
      },
    ],
  },
});

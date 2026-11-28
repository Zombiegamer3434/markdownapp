import { defineConfig } from 'vitest/config';

// TODO(ci): add `npm run test:run` to .github/workflows/ci.yml and verify.yml.
// The workflows are owned by another agent in this wave, so they were left
// untouched; the script exists and passes locally.

// Kept separate from vite.config.ts: the app build must not load the test
// runner, and the unit tests need no DOM or Svelte plugin.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: false
  }
});

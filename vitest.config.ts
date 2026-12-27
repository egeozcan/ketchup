import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    globals: true,
    // Only to end what hangs: a machine with other work takes 5 s, the default, for a test of 1.4 s.
    testTimeout: 20_000,
    clearMocks: true,
    restoreMocks: true,
  },
});

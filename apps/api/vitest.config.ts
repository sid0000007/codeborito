import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The first Fastify boot in a worker is slow when turbo runs every suite in parallel.
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});

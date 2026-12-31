import { defineConfig } from 'tsup';

/**
 * The published CLI: workspace packages (@app/*) are inlined, third-party packages stay external
 * and become the package's dependencies (scripts/pack.mjs lists them from this bundle).
 */
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: false,
  splitting: false,
  noExternal: [/^@app\//],
  // Every other bare import (including those of inlined workspace packages) stays external.
  external: [/^(?!@app\/)[^./]/],
  banner: { js: '#!/usr/bin/env node' },
});

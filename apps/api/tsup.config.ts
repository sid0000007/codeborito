import { defineConfig } from 'tsup';

/**
 * Workspace packages (@app/*) ship TypeScript source, so they are bundled into the output.
 * Their third-party runtime dependencies stay external and are therefore also declared in
 * this app's package.json (pnpm does not hoist them).
 */
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  noExternal: [/^@app\//],
});

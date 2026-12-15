import { defineConfig } from 'tsup';

/** Same bundling strategy as apps/api: inline @app/* source, keep third-party deps external. */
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

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { z } from 'zod';

// `next` runs from apps/web; the single .env lives at the repository root.
const workspaceRoot = resolve(process.cwd(), '../..');
const rootEnvFile = resolve(workspaceRoot, '.env');
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const webEnv = z
  .object({ API_INTERNAL_URL: z.url().default('http://127.0.0.1:4000') })
  .safeParse({ API_INTERNAL_URL: process.env.API_INTERNAL_URL || undefined });
if (!webEnv.success) {
  throw new Error(`Invalid web environment: ${z.prettifyError(webEnv.error)}`);
}
const apiUrl = webEnv.data.API_INTERNAL_URL.replace(/\/$/, '');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The e2e suite runs a second `next dev` beside yours; it needs its own build directory.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // The published CLI ships a self-contained server (apps/cli/scripts/pack.mjs).
  ...(process.env.NEXT_STANDALONE === '1' && { output: 'standalone' as const }),
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@app/shared', '@app/simulation-engine'],
  turbopack: { root: workspaceRoot },
  // `next dev` serves as "localhost"; also allow http://127.0.0.1:3000 to load dev resources (HMR).
  allowedDevOrigins: ['127.0.0.1'],
  // Project conventions live in docs/; don't let `next dev` write AGENTS.md into the app.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Browser calls stay same-origin (/api/v1/*); Next proxies them to the API.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
};

export default nextConfig;

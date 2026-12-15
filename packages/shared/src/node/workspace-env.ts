import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const WORKSPACE_MARKER = 'pnpm-workspace.yaml';

/** Walks up from `startDir` to the directory containing pnpm-workspace.yaml. */
export function findWorkspaceRoot(startDir: string = process.cwd()): string | null {
  let current = startDir;
  for (;;) {
    if (existsSync(join(current, WORKSPACE_MARKER))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Loads the single root `.env` into process.env. Variables already set in the
 * environment take precedence. Returns the loaded file path, or null if absent.
 */
export function loadWorkspaceEnv(startDir?: string): string | null {
  const root = findWorkspaceRoot(startDir);
  if (!root) return null;
  const envFile = join(root, '.env');
  if (!existsSync(envFile)) return null;
  process.loadEnvFile(envFile);
  return envFile;
}

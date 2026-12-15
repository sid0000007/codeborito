import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findWorkspaceRoot, loadWorkspaceEnv } from './workspace-env';

describe('workspace env', () => {
  const created: string[] = [];
  const touchedKeys = ['SHARED_TEST_FROM_FILE', 'SHARED_TEST_PRESET'];

  afterEach(() => {
    for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
    for (const key of touchedKeys) delete process.env[key];
  });

  function makeWorkspace(withEnv: string | null) {
    const root = mkdtempSync(join(tmpdir(), 'ws-'));
    created.push(root);
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    if (withEnv !== null) writeFileSync(join(root, '.env'), withEnv);
    const nested = join(root, 'apps', 'api', 'src');
    mkdirSync(nested, { recursive: true });
    return { root, nested };
  }

  it('finds the workspace root from a nested directory', () => {
    const { root, nested } = makeWorkspace(null);
    expect(findWorkspaceRoot(nested)).toBe(root);
  });

  it('loads the root .env without overriding existing variables', () => {
    const { root, nested } = makeWorkspace('SHARED_TEST_FROM_FILE=file\nSHARED_TEST_PRESET=file\n');
    process.env.SHARED_TEST_PRESET = 'shell';

    expect(loadWorkspaceEnv(nested)).toBe(join(root, '.env'));
    expect(process.env.SHARED_TEST_FROM_FILE).toBe('file');
    expect(process.env.SHARED_TEST_PRESET).toBe('shell');
  });

  it('returns null when the .env file is missing', () => {
    const { nested } = makeWorkspace(null);
    expect(loadWorkspaceEnv(nested)).toBeNull();
  });
});

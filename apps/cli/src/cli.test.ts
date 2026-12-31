import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aiFromSettings, privacyNote } from './ai';
import { acquireLock } from './lock';
import { excludeDataDir, ProjectError, resolveProject } from './project';
import { loadSettings } from './settings';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
  });

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'codeborito-unit-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('resolveProject', () => {
  it('explains what is missing', async () => {
    await expect(resolveProject(dir)).rejects.toThrow(/not inside a git repository/);
    git(dir, 'init', '-q', '-b', 'main');
    await expect(resolveProject(dir)).rejects.toThrow(/has no commits yet/);
    await expect(resolveProject(join(dir, 'nope'))).rejects.toBeInstanceOf(ProjectError);
  });

  it('finds the repository root and branch, and keeps its data out of git once', async () => {
    git(dir, 'init', '-q', '-b', 'trunk');
    await writeFile(join(dir, 'a.txt'), 'a');
    git(dir, 'add', '.');
    git(dir, 'commit', '-qm', 'a');
    const project = await resolveProject(dir);
    expect(project).toMatchObject({ branch: 'trunk', dataDir: join(project.root, '.codeborito') });
    await excludeDataDir(project);
    await excludeDataDir(project);
    const exclude = await readFile(join(dir, '.git/info/exclude'), 'utf8');
    expect(exclude.match(/\/\.codeborito\//g)).toHaveLength(1);
  });
});

describe('loadSettings', () => {
  it('reads only codeborito and AI keys, shell wins over .env.local over .env', async () => {
    await writeFile(
      join(dir, '.env'),
      'CODEBORITO_AI_PROVIDER=openrouter\nDATABASE_URL=postgres://secret\nOPENROUTER_API_KEY=a\n',
    );
    await writeFile(join(dir, '.env.local'), 'CODEBORITO_AI_PROVIDER=ollama\n');
    const settings = loadSettings(dir, { CODEBORITO_AI_MODEL: 'm', HOME: '/x' });
    expect(settings).toEqual({
      CODEBORITO_AI_PROVIDER: 'ollama',
      OPENROUTER_API_KEY: 'a',
      CODEBORITO_AI_MODEL: 'm',
    });
  });
});

describe('privacyNote', () => {
  it('says where code goes', () => {
    expect(privacyNote(aiFromSettings({}))).toMatch(/No AI configured/);
    expect(privacyNote(aiFromSettings({ CODEBORITO_AI_PROVIDER: 'ollama' }))).toMatch(
      /never leaves/,
    );
    expect(
      privacyNote(
        aiFromSettings({ CODEBORITO_AI_PROVIDER: 'openrouter', CODEBORITO_AI_API_KEY: 'k' }),
      ),
    ).toMatch(/sent to this provider/);
  });
});

describe('acquireLock', () => {
  it('lets one process run per project and recovers from a stale lock', async () => {
    const first = acquireLock(dir, 'http://127.0.0.1:1');
    expect('release' in first).toBe(true);
    await writeFile(join(dir, 'cli.lock'), JSON.stringify({ pid: process.ppid, url: 'http://x' }));
    expect(acquireLock(dir, 'http://127.0.0.1:2')).toEqual({ runningAt: 'http://x' });
    await writeFile(join(dir, 'cli.lock'), JSON.stringify({ pid: 2 ** 22 + 7, url: 'http://x' }));
    const again = acquireLock(dir, 'http://127.0.0.1:3');
    expect('release' in again).toBe(true);
  });
});

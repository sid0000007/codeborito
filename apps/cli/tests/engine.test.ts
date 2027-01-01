import { jobRuns, repositorySnapshots } from '@app/db';
import { findWorkspaceRoot } from '@app/shared/node';
import { and, eq } from 'drizzle-orm';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Engine, startEngine } from '../src/engine';
import { excludeDataDir, resolveProject } from '../src/project';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
  });

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

async function until<T>(read: () => Promise<T | undefined | null | false>, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * The local CLI end to end, without GitHub, Docker or an AI: a plain git repository on disk is
 * synced, analysed and detected; the panel's API signs in with a one-time link; a new commit is
 * picked up by the watcher.
 */
describe('codeborito engine', () => {
  let dir: string;
  let engine: Engine;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'codeborito-cli-'));
    const fixture = resolve(findWorkspaceRoot()!, 'packages/ai-engine/fixtures/node-api');
    await cp(fixture, dir, { recursive: true });
    git(dir, 'init', '--quiet', '--initial-branch=main');
    git(dir, 'add', '.');
    git(dir, 'commit', '--quiet', '-m', 'Add todo API with queue and auth');
    const project = await resolveProject(join(dir, 'src'));
    await excludeDataDir(project);
    engine = await startEngine({
      project,
      settings: {},
      port: await freePort(),
      web: false,
      watchMs: 300,
    });
  }, 60_000);

  afterAll(async () => {
    await engine?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps its data out of git', async () => {
    expect(await readFile(join(dir, '.git/info/exclude'), 'utf8')).toContain('/.codeborito/');
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it('syncs, analyses and detects the working repository', async () => {
    const detect = await until(async () => {
      const [run] = await engine.db
        .select()
        .from(jobRuns)
        .where(and(eq(jobRuns.repositoryId, engine.repositoryId), eq(jobRuns.kind, 'repo.detect')));
      return run && ['succeeded', 'failed', 'skipped'].includes(run.status) && run;
    });
    expect(detect.status).toBe('succeeded');
    const failed = await engine.db.select().from(jobRuns).where(eq(jobRuns.status, 'failed'));
    expect(failed).toEqual([]);
  }, 90_000);

  it('signs in once with the one-time link, then serves the learner', async () => {
    const link = engine.signInUrl();
    const res = await fetch(link, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${engine.url}/repositories/${engine.repositoryId}`);
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const repos = await fetch(`${engine.url}/api/v1/repositories`, { headers: { cookie } });
    expect(repos.status).toBe(200);
    expect(JSON.stringify(await repos.json())).toContain(engine.repositoryId);
    const phases = await fetch(`${engine.url}/api/v1/repositories/${engine.repositoryId}/phases`, {
      headers: { cookie },
    });
    expect(phases.status).toBe(200);

    const local = await fetch(`${engine.url}/api/v1/local`, { headers: { cookie } });
    expect(await local.json()).toMatchObject({
      data: {
        mode: 'local',
        project: { branch: 'main', repositoryId: engine.repositoryId },
        ai: { configured: false },
      },
    });

    expect((await fetch(link, { redirect: 'manual' })).status).toBe(401); // used
    expect((await fetch(`${engine.url}/api/v1/repositories`)).status).toBe(401);
  });

  it('picks up a new commit on the followed branch', async () => {
    await writeFile(join(dir, 'NOTES.md'), '# Notes\n');
    git(dir, 'add', 'NOTES.md');
    git(dir, 'commit', '--quiet', '-m', 'Add notes');
    const head = git(dir, 'rev-parse', 'HEAD').trim();
    await until(async () => {
      const rows = await engine.db
        .select()
        .from(repositorySnapshots)
        .where(eq(repositorySnapshots.commitSha, head));
      return rows.length > 0;
    }, 30_000);
    await engine.idle();
  }, 60_000);
});

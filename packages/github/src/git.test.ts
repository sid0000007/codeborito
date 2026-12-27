import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchBranch, listTree, readBlobs, recentCommits } from './git';

let root: string;
let origin: string;
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z',
      GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z',
    },
  }).toString();

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'codeborito-git-'));
  origin = join(root, 'origin');
  await mkdir(join(origin, 'src'), { recursive: true });
  run(origin, 'init', '--quiet', '--initial-branch=main');
  await writeFile(join(origin, 'README.md'), '# fixture\n');
  run(origin, 'add', '.');
  run(origin, 'commit', '--quiet', '-m', 'initial commit');
  await writeFile(join(origin, 'src', 'index.ts'), 'export const answer = 42;\n');
  await writeFile(join(origin, 'empty.txt'), '');
  run(origin, 'add', '.');
  run(origin, 'commit', '--quiet', '-m', 'add source');
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe('git snapshot access', () => {
  it('fetches a branch into a bare clone and reads files at the exact commit', async () => {
    const dir = join(root, 'clones', 'repo.git');
    const sha = await fetchBranch({ dir, url: origin, branch: 'main' });
    expect(sha).toBe(run(origin, 'rev-parse', 'HEAD').trim());

    const tree = await listTree(dir, sha);
    expect(tree.map((e) => [e.path, e.bytes])).toEqual([
      ['README.md', 10],
      ['empty.txt', 0],
      ['src/index.ts', 26],
    ]);
    const blobs = await readBlobs(
      dir,
      tree.map((e) => e.blobSha),
    );
    expect(tree.map((e) => blobs.get(e.blobSha))).toEqual([
      '# fixture\n',
      '',
      'export const answer = 42;\n',
    ]);

    const commits = await recentCommits(dir, sha);
    expect(commits.map((c) => [c.subject, c.files])).toEqual([
      ['add source', ['empty.txt', 'src/index.ts']],
      ['initial commit', ['README.md']],
    ]);
    expect(commits[0]!.authoredAt.toISOString()).toBe('2026-01-02T03:04:05.000Z');

    // Re-fetching is idempotent and picks up new commits.
    await writeFile(join(origin, 'README.md'), '# changed\n');
    run(origin, 'commit', '--quiet', '-am', 'update readme');
    const next = await fetchBranch({ dir, url: origin, branch: 'main' });
    expect(next).not.toBe(sha);
    expect((await recentCommits(dir, next, 1))[0]!.subject).toBe('update readme');
  });

  it('rejects branch names that could be read as options or ranges', async () => {
    await expect(
      fetchBranch({ dir: join(root, 'x.git'), url: origin, branch: '--upload-pack=x' }),
    ).rejects.toThrow('unsupported branch name');
  });
});

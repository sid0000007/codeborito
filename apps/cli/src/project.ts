import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await run('git', args, { cwd, encoding: 'utf8' })).stdout.trim();

export interface LocalProject {
  /** Top-level directory of the git repository. */
  root: string;
  /** Display name, e.g. "my-app". */
  name: string;
  /** The branch that is followed (the one checked out). */
  branch: string;
  /** Where codeborito keeps its database, clones and media for this project. */
  dataDir: string;
}

export class ProjectError extends Error {
  override readonly name = 'ProjectError';
}

/** Finds the git repository containing `dir` and the branch to follow. */
export async function resolveProject(dir: string): Promise<LocalProject> {
  const start = resolve(dir);
  if (!existsSync(start)) throw new ProjectError(`${start} does not exist.`);
  let root: string;
  try {
    root = await git(start, 'rev-parse', '--show-toplevel');
  } catch {
    throw new ProjectError(
      `${start} is not inside a git repository. Run codeborito in a project that uses git.`,
    );
  }
  let branch: string;
  try {
    branch = await git(root, 'symbolic-ref', '--short', 'HEAD');
  } catch {
    throw new ProjectError('HEAD is detached. Check out a branch (e.g. `git switch main`) first.');
  }
  try {
    await git(root, 'rev-parse', '--verify', 'HEAD^{commit}');
  } catch {
    throw new ProjectError(`Branch ${branch} has no commits yet. Commit something first.`);
  }
  return { root, name: basename(root), branch, dataDir: join(root, '.codeborito') };
}

/**
 * Keeps `.codeborito/` out of git without touching tracked files: the pattern goes into the
 * repository's local exclude file (`.git/info/exclude`), which is never committed.
 */
export async function excludeDataDir(project: LocalProject): Promise<void> {
  const gitDir = resolve(project.root, await git(project.root, 'rev-parse', '--git-dir'));
  const exclude = join(gitDir, 'info', 'exclude');
  const current = existsSync(exclude) ? await readFile(exclude, 'utf8') : '';
  if (current.split('\n').some((l) => l.trim() === '/.codeborito/' || l.trim() === '.codeborito/'))
    return;
  await mkdir(join(gitDir, 'info'), { recursive: true });
  await appendFile(
    exclude,
    `${current && !current.endsWith('\n') ? '\n' : ''}# codeborito's local data\n/.codeborito/\n`,
  );
}

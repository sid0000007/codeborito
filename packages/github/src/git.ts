import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Git access through the system `git` binary. Repositories are kept as bare clones, and files
 * are read from git objects at an exact commit, so analysis never depends on a checkout.
 */

export interface GitAuth {
  /** A short-lived installation token; sent as an HTTP header, never written to disk or argv. */
  token: string;
}

export interface TreeEntry {
  path: string;
  blobSha: string;
  bytes: number;
}

export interface CommitInfo {
  sha: string;
  authorName: string;
  authoredAt: Date;
  subject: string;
  files: string[];
}

const MAX_BUFFER = 64 * 1024 * 1024;

function gitEnv(auth?: GitAuth): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
    GCM_INTERACTIVE: 'never',
    LC_ALL: 'C',
  };
  if (auth) {
    // Config through the environment keeps the credential out of the process list and .git/config.
    const basic = Buffer.from(`x-access-token:${auth.token}`).toString('base64');
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.extraHeader';
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
  }
  return env;
}

export class GitError extends Error {
  override readonly name = 'GitError';
}

function git(args: string[], options: { cwd?: string; auth?: GitAuth; timeoutMs?: number } = {}) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: options.cwd,
        env: gitEnv(options.auth),
        maxBuffer: MAX_BUFFER,
        timeout: options.timeoutMs ?? 120_000,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        // stderr may echo the remote URL but never the header; keep the first lines only.
        const detail = stderr.trim().split('\n').slice(0, 3).join(' ');
        reject(new GitError(`git ${args[0]} failed: ${detail || error.message}`));
      },
    );
  });
}

export interface FetchOptions {
  dir: string;
  url: string;
  branch: string;
  auth?: GitAuth;
  /** History depth to keep; bounds clone size for large repositories. */
  depth?: number;
  timeoutMs?: number;
}

/**
 * Creates the bare repository if needed and fetches `branch` into refs/heads/<branch>.
 * Returns the fetched commit SHA. Safe to call repeatedly; a corrupt clone is recreated.
 */
export async function fetchBranch({
  dir,
  url,
  branch,
  auth,
  depth = 200,
  timeoutMs = 600_000,
}: FetchOptions): Promise<string> {
  if (!/^[\w./-]+$/.test(branch) || branch.startsWith('-') || branch.includes('..'))
    throw new GitError(`unsupported branch name: ${branch}`);
  const fetch = async () => {
    if (!existsSync(dir)) {
      await mkdir(dirname(dir), { recursive: true });
      await git(['init', '--bare', '--quiet', dir]);
    }
    await git(
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--prune',
        `--depth=${depth}`,
        '--',
        url,
        `+refs/heads/${branch}:refs/heads/${branch}`,
      ],
      { cwd: dir, timeoutMs, ...(auth ? { auth } : {}) },
    );
    return (
      await git(['rev-parse', '--verify', `refs/heads/${branch}^{commit}`], { cwd: dir })
    ).trim();
  };
  try {
    return await fetch();
  } catch (error) {
    if (!existsSync(dir)) throw error;
    // A half-written clone (crash mid-fetch) is cheaper to rebuild than to repair.
    await rm(dir, { recursive: true, force: true });
    return fetch();
  }
}

/**
 * The commit `branch` points to on the remote, without fetching anything (`git ls-remote`).
 * Null when the branch does not exist. Cheap enough to poll.
 */
export async function remoteHead({
  url,
  branch,
  auth,
  timeoutMs = 30_000,
}: Omit<FetchOptions, 'dir' | 'depth'>): Promise<string | null> {
  if (!/^[\w./-]+$/.test(branch) || branch.startsWith('-') || branch.includes('..'))
    throw new GitError(`unsupported branch name: ${branch}`);
  const out = await git(['ls-remote', '--', url, `refs/heads/${branch}`], {
    timeoutMs,
    ...(auth ? { auth } : {}),
  });
  const line = out.split('\n').find((l) => l.endsWith(`\trefs/heads/${branch}`));
  return line ? line.split('\t')[0]! : null;
}

/** True when the commit object is present in the local clone. */
export async function hasCommit(dir: string, sha: string): Promise<boolean> {
  if (!existsSync(dir) || !/^[0-9a-f]{40}$/.test(sha)) return false;
  return git(['cat-file', '-e', `${sha}^{commit}`], { cwd: dir }).then(
    () => true,
    () => false,
  );
}

export async function commitDate(dir: string, sha: string): Promise<Date> {
  return new Date((await git(['show', '-s', '--format=%cI', sha], { cwd: dir })).trim());
}

/** Lists every blob in the commit's tree with its size. Submodules and symlinks are excluded. */
export async function listTree(dir: string, sha: string): Promise<TreeEntry[]> {
  const out = await git(['ls-tree', '-r', '-l', '-z', '--full-tree', sha], { cwd: dir });
  const entries: TreeEntry[] = [];
  for (const record of out.split('\0')) {
    if (!record) continue;
    // "<mode> SP <type> SP <object> SP+ <size> TAB <path>"
    const tab = record.indexOf('\t');
    const [mode, type, object, size] = record.slice(0, tab).split(/\s+/);
    if (type !== 'blob' || mode === '120000' || !object || !size) continue;
    entries.push({ path: record.slice(tab + 1), blobSha: object, bytes: Number(size) });
  }
  return entries;
}

/**
 * Reads blobs through one `git cat-file --batch` process. Returns contents keyed by blob SHA,
 * decoded as UTF-8 (callers detect binary content themselves).
 */
export function readBlobs(dir: string, blobShas: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(blobShas)];
  return new Promise((resolve, reject) => {
    const result = new Map<string, string>();
    if (wanted.length === 0) return resolve(result);
    const child = spawn('git', ['cat-file', '--batch'], { cwd: dir, env: gitEnv() });
    let buffer = Buffer.alloc(0);
    let index = 0;
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdout.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const newline = buffer.indexOf(10);
        if (newline === -1) return;
        const header = buffer.subarray(0, newline).toString('utf8');
        if (header.endsWith(' missing')) {
          buffer = buffer.subarray(newline + 1);
          index++;
          continue;
        }
        const [sha, , sizeText] = header.split(' ');
        const size = Number(sizeText);
        if (buffer.length < newline + 1 + size + 1) return;
        result.set(sha!, buffer.subarray(newline + 1, newline + 1 + size).toString('utf8'));
        buffer = buffer.subarray(newline + 1 + size + 1);
        index++;
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (index >= wanted.length) resolve(result);
      else reject(new GitError(`git cat-file exited with ${code}: ${stderr.trim()}`));
    });
    child.stdin.end(`${wanted.join('\n')}\n`);
  });
}

/** Recent commits reachable from `sha`, newest first, with the paths each one changed. */
export async function recentCommits(dir: string, sha: string, limit = 200): Promise<CommitInfo[]> {
  const out = await git(
    [
      'log',
      `--max-count=${limit}`,
      '--name-only',
      '--no-renames',
      '--format=%x1e%H%x1f%an%x1f%aI%x1f%s',
      sha,
    ],
    { cwd: dir },
  );
  return out
    .split('\x1e')
    .filter((r) => r.trim())
    .map((record) => {
      const [head, ...rest] = record.split('\n');
      const [hash, authorName, authoredAt, subject] = head!.split('\x1f');
      return {
        sha: hash!,
        authorName: authorName ?? '',
        authoredAt: new Date(authoredAt!),
        subject: subject ?? '',
        files: rest.filter(Boolean).slice(0, 200),
      };
    });
}

export const cloneUrl = (fullName: string) => `https://github.com/${fullName}.git`;

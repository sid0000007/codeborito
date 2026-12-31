import { githubInstallations, repositories, repositoryConfiguration, type Database } from '@app/db';
import {
  type AppCredentials,
  cloneUrl,
  fetchBranch,
  type GitAuth,
  hasCommit,
  installationToken,
  remoteHead,
} from '@app/github';
import { UnrecoverableError } from 'bullmq';
import { eq } from 'drizzle-orm';
import { join } from 'node:path';
import { SkipJob } from '../jobs/runtime';

export interface RepositoryAccessDeps {
  db: Database;
  storageDir: string;
  githubApp: AppCredentials | null;
  /** Overrides the clone URL (tests use local fixture repositories). */
  remoteUrl?: (repo: { fullName: string; githubId: number }) => string;
  /** Overrides installation token minting (tests). */
  token?: (installationId: number, githubRepoId: number) => Promise<string>;
}

export type RepositoryContext = Awaited<ReturnType<typeof loadMonitoredRepository>>;

/**
 * Loads a repository and re-checks, at execution time, that it is still monitored and its
 * installation is active. Queued jobs must not fetch code the learner has since disconnected.
 */
export async function loadMonitoredRepository(db: Database, repositoryId: string) {
  const [row] = await db
    .select({
      id: repositories.id,
      projectId: repositories.projectId,
      githubId: repositories.githubId,
      fullName: repositories.fullName,
      defaultBranch: repositories.defaultBranch,
      isPrivate: repositories.isPrivate,
      installationId: repositories.installationId,
      installationStatus: githubInstallations.status,
      monitoringEnabled: repositoryConfiguration.monitoringEnabled,
    })
    .from(repositories)
    .innerJoin(githubInstallations, eq(githubInstallations.id, repositories.installationId))
    .innerJoin(repositoryConfiguration, eq(repositoryConfiguration.repositoryId, repositories.id))
    .where(eq(repositories.id, repositoryId));
  if (!row) throw new SkipJob('Repository was removed from the project.');
  if (!row.monitoringEnabled) throw new SkipJob('Repository monitoring is turned off.');
  if (row.installationStatus !== 'active')
    throw new SkipJob(`GitHub App installation is ${row.installationStatus}.`);
  return row;
}

export const cloneDir = (storageDir: string, repositoryId: string) =>
  join(storageDir, 'repos', `${repositoryId}.git`);

async function gitAuth(
  deps: RepositoryAccessDeps,
  repo: RepositoryContext,
): Promise<GitAuth | undefined> {
  if (deps.token) return { token: await deps.token(repo.installationId, repo.githubId) };
  if (deps.githubApp)
    return { token: await installationToken(deps.githubApp, repo.installationId, repo.githubId) };
  // A local remote (the CLI's own project, test fixtures) is read straight from disk.
  if (deps.remoteUrl) return undefined;
  if (repo.isPrivate)
    throw new UnrecoverableError(
      'Private repositories need GITHUB_APP_PRIVATE_KEY (see README: Connect a GitHub App).',
    );
  return undefined; // public repositories can be fetched anonymously
}

/** Fetches the repository's default branch into its bare clone; returns the head commit SHA. */
export async function fetchDefaultBranch(deps: RepositoryAccessDeps, repo: RepositoryContext) {
  const auth = await gitAuth(deps, repo);
  return fetchBranch({
    dir: cloneDir(deps.storageDir, repo.id),
    url: deps.remoteUrl ? deps.remoteUrl(repo) : cloneUrl(repo.fullName),
    branch: repo.defaultBranch,
    ...(auth ? { auth } : {}),
  });
}

/** The default branch's head commit on GitHub, without fetching (for polling). */
export async function remoteDefaultHead(deps: RepositoryAccessDeps, repo: RepositoryContext) {
  const auth = await gitAuth(deps, repo);
  return remoteHead({
    url: deps.remoteUrl ? deps.remoteUrl(repo) : cloneUrl(repo.fullName),
    branch: repo.defaultBranch,
    ...(auth ? { auth } : {}),
  });
}

/** Ensures `sha` is present locally, re-fetching if the clone was deleted or pruned. */
export async function ensureCommit(
  deps: RepositoryAccessDeps,
  repo: RepositoryContext,
  sha: string,
) {
  const dir = cloneDir(deps.storageDir, repo.id);
  if (await hasCommit(dir, sha)) return dir;
  await fetchDefaultBranch(deps, repo);
  if (!(await hasCommit(dir, sha)))
    throw new UnrecoverableError(`Commit ${sha.slice(0, 7)} is no longer on the default branch.`);
  return dir;
}

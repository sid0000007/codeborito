'use client';

import { githubWorkspaceSchema } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { apiClient } from '@/lib/api';
import { ApiClientError } from '@/lib/api-client';
import { learningKeys } from '@/features/jobs/api';
import { ConnectedRepositories } from '@/features/repositories/connected-repositories';
import { LocalSignInHint } from '@/features/local/local-sign-in-hint';
import { isLocal } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';

const key = ['github', 'workspace'] as const;
export default function RepositoriesPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading repositories" />}>
      <RepositorySettings />
    </Suspense>
  );
}
function RepositorySettings() {
  const failed = useSearchParams().get('connection') === 'failed';
  const cache = useQueryClient();
  const mode = useLocalMode();
  const workspace = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      apiClient.get('/api/v1/github/workspace', githubWorkspaceSchema, { signal }),
    retry: false,
    // The local CLI has no GitHub: nothing to ask.
    enabled: !isLocal(mode),
  });
  const save = useMutation({
    mutationFn: (body: { installationId: number; githubId: number; selected: boolean }) =>
      apiClient.request('/api/v1/repositories', {
        method: 'POST',
        body,
        schema: z.object({ selected: z.boolean() }),
      }),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: key });
      void cache.invalidateQueries({ queryKey: learningKeys.repositories });
    },
  });
  const logout = useMutation({
    mutationFn: () =>
      apiClient.request('/api/v1/auth/logout', {
        method: 'POST',
        schema: z.object({ signedOut: z.boolean() }),
      }),
    onSuccess: () => {
      cache.clear();
      window.location.assign('/repositories');
    },
  });
  const { data, error } = workspace;
  if (mode.kind === 'local')
    return (
      <>
        <PageHeader
          title={mode.info.project.name}
          description={`Watching ${mode.info.project.branch} for new commits.`}
        />
        <ConnectedRepositories />
      </>
    );
  if (mode.kind === 'signed-out')
    return (
      <>
        <PageHeader title="Repositories" />
        <LocalSignInHint />
      </>
    );
  const connect = (
    <a className="underline" href="/api/v1/auth/github/login">
      Sign in with GitHub
    </a>
  );
  return (
    <>
      <PageHeader
        title="Repositories"
        description="Choose which repositories your learning project monitors."
      />
      {failed && (
        <ErrorState
          title="GitHub sign-in was not completed"
          message="The authorization expired, was cancelled, or could not be verified. Start sign-in again using the configured local web address."
        />
      )}
      {workspace.isPending || (mode.kind === 'pending' && error) ? (
        <LoadingState label="Checking your GitHub connection" />
      ) : error ? (
        <div className="space-y-4">
          {error instanceof ApiClientError && error.status === 401 ? (
            <>
              <p>{error.message}</p>
              {connect}
            </>
          ) : (
            <>
              {/* Without a GitHub App (e.g. the local demo sign-in) repositories that are
                  already connected still work; only connecting new ones needs GitHub. */}
              <p className="text-sm text-zinc-500">
                Connecting new repositories is unavailable: {error.message}{' '}
                <Button variant="ghost" onClick={() => void workspace.refetch()}>
                  Retry
                </Button>
              </p>
              <section className="space-y-3">
                <h2 className="font-semibold">Connected repositories</h2>
                <ConnectedRepositories />
              </section>
            </>
          )}
        </div>
      ) : (
        data && (
          <div className="space-y-6">
            <p>
              Signed in as <strong>{data.login}</strong> ·{' '}
              <Button variant="ghost" onClick={() => logout.mutate()}>
                Sign out
              </Button>
            </p>
            <a className="underline" href={data.installUrl}>
              Install or configure the GitHub App
            </a>
            <section className="space-y-3">
              <h2 className="font-semibold">Connected repositories</h2>
              <ConnectedRepositories />
            </section>
            <section>
              <h2 className="font-semibold">Installations</h2>
              {!data.installations.length && (
                <p>Install the app on GitHub, choose repositories there, then refresh this list.</p>
              )}
              {data.installations.map((i) => (
                <div key={i.id} className="rounded border bg-white p-4 my-3">
                  <h3>
                    {i.login} · {i.status}
                  </h3>
                  {data.groups
                    .find((g) => g.installationId === i.id)
                    ?.repos.map((r) => (
                      <label key={r.githubId} className="flex items-center gap-2 py-2">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          disabled={save.isPending}
                          onChange={(e) =>
                            save.mutate({
                              installationId: i.id,
                              githubId: r.githubId,
                              selected: e.target.checked,
                            })
                          }
                        />
                        {r.fullName} · {r.isPrivate ? 'private' : 'public'} · {r.defaultBranch}
                      </label>
                    ))}
                </div>
              ))}
              <Button onClick={() => void workspace.refetch()}>Refresh installations</Button>
            </section>
            {(save.error || logout.error) && (
              <ErrorState
                title="Change not saved"
                message={(save.error ?? logout.error)!.message}
              />
            )}
          </div>
        )
      )}
    </>
  );
}

'use client';

import { githubWorkspaceSchema } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { ExternalLink, LogOut, Plug, RefreshCw, UserRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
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
          eyebrow="Your project"
          title={mode.info.project.name}
          description={`Watching ${mode.info.project.branch} for new commits.`}
        />
        <ConnectedRepositories />
      </>
    );
  if (mode.kind === 'signed-out')
    return (
      <>
        <PageHeader eyebrow="Repositories" title="Sign in" />
        <LocalSignInHint />
      </>
    );
  const connected = (
    <section className="space-y-3" aria-labelledby="connected-title">
      <h2 id="connected-title" className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
        Connected repositories
      </h2>
      <ConnectedRepositories />
    </section>
  );
  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Repositories"
        description="Choose which repositories your learning project monitors."
      />
      {failed && (
        <ErrorState
          className="mb-6"
          title="GitHub sign-in was not completed"
          message="The authorization expired, was cancelled, or could not be verified. Start sign-in again using the configured local web address."
        />
      )}
      {workspace.isPending || (mode.kind === 'pending' && error) ? (
        <LoadingState label="Checking your GitHub connection" />
      ) : error ? (
        <div className="space-y-6">
          {error instanceof ApiClientError && error.status === 401 ? (
            <EmptyState
              icon={Plug}
              title="Connect GitHub"
              description={error.message}
              action={
                <a className={buttonClasses()} href="/api/v1/auth/github/login">
                  Sign in with GitHub
                </a>
              }
            />
          ) : (
            <>
              {/* Without a GitHub App (e.g. the local demo sign-in) repositories that are
                  already connected still work; only connecting new ones needs GitHub. */}
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                <p className="min-w-0 flex-1">
                  Connecting new repositories is unavailable: {error.message}
                </p>
                <Button variant="secondary" size="sm" onClick={() => void workspace.refetch()}>
                  Retry
                </Button>
              </div>
              {connected}
            </>
          )}
        </div>
      ) : (
        data && (
          <div className="space-y-8">
            <Card>
              <CardContent className="flex flex-wrap items-center gap-3 pt-5 sm:pt-6">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-zinc-100">
                  <UserRound className="size-5 text-zinc-600" aria-hidden />
                </span>
                <p className="min-w-0 flex-1 text-sm text-zinc-700">
                  Signed in to GitHub as <strong className="text-zinc-900">{data.login}</strong>
                </p>
                <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                  <a
                    className={buttonClasses({
                      variant: 'secondary',
                      className: 'flex-1 sm:flex-none',
                    })}
                    href={data.installUrl}
                  >
                    <ExternalLink aria-hidden />
                    Install or configure the GitHub App
                  </a>
                  <Button variant="ghost" onClick={() => logout.mutate()}>
                    <LogOut aria-hidden />
                    Sign out
                  </Button>
                </div>
              </CardContent>
            </Card>
            {connected}
            <section className="space-y-3" aria-labelledby="installations-title">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="installations-title"
                  className="text-xs font-bold tracking-wide text-zinc-500 uppercase"
                >
                  Installations
                </h2>
                <Button variant="secondary" size="sm" onClick={() => void workspace.refetch()}>
                  <RefreshCw aria-hidden />
                  Refresh installations
                </Button>
              </div>
              {!data.installations.length && (
                <EmptyState
                  icon={Plug}
                  title="No installations yet"
                  description="Install the app on GitHub, choose repositories there, then refresh this list."
                />
              )}
              {data.installations.map((i) => {
                const repos = data.groups.find((g) => g.installationId === i.id)?.repos ?? [];
                return (
                  <Card key={i.id}>
                    <CardHeader className="flex-row flex-wrap items-center gap-2">
                      <h3 className="min-w-0 flex-1 text-[17px] font-semibold text-zinc-900">
                        {i.login}
                      </h3>
                      <Badge variant={i.status === 'active' ? 'success' : 'warning'}>
                        {i.status}
                      </Badge>
                    </CardHeader>
                    <CardContent>
                      <ul className="divide-y divide-zinc-100">
                        {repos.map((r) => (
                          <li key={r.githubId}>
                            <label className="-mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-zinc-50">
                              <input
                                type="checkbox"
                                className="size-4 shrink-0 accent-brand-600"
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
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-zinc-900">
                                  {r.fullName}
                                </span>
                                <span className="text-xs text-zinc-500">
                                  {r.isPrivate ? 'private' : 'public'} · {r.defaultBranch}
                                </span>
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                );
              })}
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

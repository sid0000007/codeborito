'use client';

import { ErrorState } from '@/components/ui/states';
import { errorDigest } from '@/lib/errors';

/** Route-segment error boundary: keeps the app shell; `retry` re-fetches and re-renders. */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorState
      title="This page failed to load"
      message="An unexpected error occurred while rendering this page."
      reference={errorDigest(error)}
      onRetry={retry}
    />
  );
}

'use client';

import { useQuery } from '@tanstack/react-query';
import { localApi, localKeys } from './api';
import { errorText, type LocalMode, localModeFrom } from './mode';

/** Whether the panel is served by the local CLI (see `LocalMode`). Asked once per page load. */
export function useLocalMode(): LocalMode {
  const query = useQuery({
    queryKey: localKeys.info,
    queryFn: ({ signal }) => localApi.info(signal),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return localModeFrom(query);
}

/** `errorText` bound to the current mode: in the CLI, 401s point to the sign-in link. */
export function useErrorText(): (error: Error) => string {
  const mode = useLocalMode();
  return (error) => errorText(error, mode);
}

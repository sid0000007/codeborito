import { localInfoSchema } from '@app/shared';
import { apiClient } from '@/lib/api';

export const localKeys = { info: ['local', 'info'] as const };

export const localApi = {
  /** 200 in the local CLI when signed in, 401 in the CLI when signed out, 404 when hosted. */
  info: (signal?: AbortSignal) =>
    apiClient.get('/api/v1/local', localInfoSchema, signal ? { signal } : {}),
};

import { z } from 'zod';

export const githubWorkspaceSchema = z.object({
  login: z.string(),
  projectId: z.uuid(),
  installUrl: z.url(),
  installations: z.array(
    z.object({
      id: z.number(),
      login: z.string(),
      status: z.enum(['active', 'suspended', 'unavailable']),
    }),
  ),
  groups: z.array(
    z.object({
      installationId: z.number(),
      repos: z.array(
        z.object({
          githubId: z.number(),
          fullName: z.string(),
          defaultBranch: z.string(),
          isPrivate: z.boolean(),
          selected: z.boolean(),
        }),
      ),
    }),
  ),
});

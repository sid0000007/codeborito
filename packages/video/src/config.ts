import { join } from 'node:path';
import { z } from 'zod';
import type { S3Options } from './storage';

/** Media env settings, shared by the worker (writes) and the API (serves). */
export const mediaEnvShape = {
  /** s3 (Floci locally, AWS in production) or filesystem (under STORAGE_DIR/media). */
  MEDIA_STORAGE: z.enum(['s3', 'filesystem']).default('filesystem'),
  /** Empty for AWS; http://localhost:4566 for Floci. */
  S3_ENDPOINT: z
    .url()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(3).default('codeborito-media'),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** kokoro: local Kokoro-82M; none: no videos. */
  TTS_PROVIDER: z.enum(['kokoro', 'none']).default('kokoro'),
  TTS_VOICE: z
    .string()
    .regex(/^[a-z]{2}_[a-z]+$/)
    .default('af_heart'),
};

export type MediaStorageConfig =
  { kind: 's3'; s3: S3Options } | { kind: 'filesystem'; root: string };
export interface MediaConfig {
  storage: MediaStorageConfig;
  tts: { provider: 'kokoro'; voice: string } | null;
}

export function mediaConfigFrom(
  env: z.infer<z.ZodObject<typeof mediaEnvShape>>,
  storageDir: string,
): MediaConfig {
  const storage: MediaStorageConfig =
    env.MEDIA_STORAGE === 's3'
      ? {
          kind: 's3',
          s3: {
            bucket: env.S3_BUCKET,
            region: env.S3_REGION,
            ...(env.S3_ENDPOINT && { endpoint: env.S3_ENDPOINT }),
            forcePathStyle: env.S3_FORCE_PATH_STYLE
              ? env.S3_FORCE_PATH_STYLE === 'true'
              : Boolean(env.S3_ENDPOINT),
            ...(env.S3_ACCESS_KEY_ID && { accessKeyId: env.S3_ACCESS_KEY_ID }),
            ...(env.S3_SECRET_ACCESS_KEY && { secretAccessKey: env.S3_SECRET_ACCESS_KEY }),
          },
        }
      : { kind: 'filesystem', root: join(storageDir, 'media') };
  return {
    storage,
    tts: env.TTS_PROVIDER === 'kokoro' ? { provider: 'kokoro', voice: env.TTS_VOICE } : null,
  };
}

import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type * as S3Sdk from '@aws-sdk/client-s3';

/** A byte range, inclusive, as in HTTP `Range: bytes=start-end`. */
export interface ByteRange {
  start: number;
  end: number;
}

export interface StoredObject {
  body: Readable;
  /** Total size of the object. */
  size: number;
  /** The range served (the whole object when no range was asked). */
  range: ByteRange;
  contentType: string;
}

/** Where lesson media lives: S3 in production (Floci locally) or a directory. */
export interface MediaStorage {
  readonly kind: 's3' | 'filesystem';
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Null when the object does not exist. */
  get(key: string, range?: ByteRange | null): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
  /** Creates the bucket/directory if needed. */
  ensureReady(): Promise<void>;
}

/** Parses a single `bytes=` range against an object size; null when absent or unsatisfiable. */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null; // multi-range or malformed: serve whole object
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

const safeKey = (key: string) => {
  if (!/^[A-Za-z0-9/_.-]+$/.test(key) || key.includes('..') || key.startsWith('/'))
    throw new Error(`invalid storage key "${key}"`);
  return key;
};

export function filesystemStorage(root: string): MediaStorage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const p = resolve(base, safeKey(key));
    if (!p.startsWith(base + sep)) throw new Error('storage key escapes the media directory');
    return p;
  };
  const meta = (key: string) => `${pathOf(key)}.content-type`;
  return {
    kind: 'filesystem',
    async ensureReady() {
      await mkdir(base, { recursive: true });
    },
    async put(key, body, contentType) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, body);
      await writeFile(meta(key), contentType);
    },
    async get(key, range) {
      const p = pathOf(key);
      let size: number;
      try {
        size = (await stat(p)).size;
      } catch {
        return null;
      }
      const r = range ?? { start: 0, end: size - 1 };
      const contentType = await readFile(meta(key), 'utf8').catch(() => 'application/octet-stream');
      return {
        body: createReadStream(p, { start: r.start, end: r.end }),
        size,
        range: r,
        contentType,
      };
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
      await rm(meta(key), { force: true });
    },
  };
}

export interface S3Options {
  bucket: string;
  region: string;
  /** Set for Floci/LocalStack (e.g. http://localhost:4566); omit for AWS. */
  endpoint?: string;
  forcePathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export function s3Storage(options: S3Options): MediaStorage {
  type S3 = typeof S3Sdk;
  let sdk: Promise<{ mod: S3; client: InstanceType<S3['S3Client']> }> | undefined;
  const load = () =>
    (sdk ??= import('@aws-sdk/client-s3').then((mod) => ({
      mod,
      client: new mod.S3Client({
        region: options.region,
        ...(options.endpoint && { endpoint: options.endpoint }),
        forcePathStyle: options.forcePathStyle ?? Boolean(options.endpoint),
        ...(options.accessKeyId &&
          options.secretAccessKey && {
            credentials: {
              accessKeyId: options.accessKeyId,
              secretAccessKey: options.secretAccessKey,
            },
          }),
      }),
    })));
  return {
    kind: 's3',
    async ensureReady() {
      const { mod, client } = await load();
      try {
        await client.send(new mod.HeadBucketCommand({ Bucket: options.bucket }));
      } catch {
        await client.send(new mod.CreateBucketCommand({ Bucket: options.bucket }));
      }
    },
    async put(key, body, contentType) {
      const { mod, client } = await load();
      await client.send(
        new mod.PutObjectCommand({
          Bucket: options.bucket,
          Key: safeKey(key),
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    async get(key, range) {
      const { mod, client } = await load();
      try {
        const res = await client.send(
          new mod.GetObjectCommand({
            Bucket: options.bucket,
            Key: safeKey(key),
            ...(range && { Range: `bytes=${range.start}-${range.end}` }),
          }),
        );
        const total = res.ContentRange
          ? Number(res.ContentRange.split('/')[1])
          : Number(res.ContentLength ?? 0);
        const served = range ?? { start: 0, end: total - 1 };
        return {
          body: res.Body as Readable,
          size: total,
          range: served,
          contentType: res.ContentType ?? 'application/octet-stream',
        };
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === 'NoSuchKey' || name === 'NotFound') return null;
        throw error;
      }
    },
    async delete(key) {
      const { mod, client } = await load();
      await client.send(new mod.DeleteObjectCommand({ Bucket: options.bucket, Key: safeKey(key) }));
    },
  };
}

/** Storage from environment-style settings. */
export function mediaStorageFrom(
  config: { kind: 's3'; s3: S3Options } | { kind: 'filesystem'; root: string },
): MediaStorage {
  return config.kind === 's3' ? s3Storage(config.s3) : filesystemStorage(config.root);
}

/** Size of an object, reading only its first byte (for HEAD-like checks). */
export async function objectSize(storage: MediaStorage, key: string): Promise<number | null> {
  const o = await storage.get(key, { start: 0, end: 0 });
  if (!o) return null;
  o.body.destroy();
  return o.size;
}

export const mediaKey = (repositoryId: string, lectureId: string, file: string) =>
  join('lessons', repositoryId, lectureId, file).split(sep).join('/');

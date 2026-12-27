import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analyzeSnapshot, type FileFacts, type FileFactsCache } from './analyze';
import { directorySource } from './directory-source';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '../../fixtures');
const golden = join(here, '__golden__');

/**
 * Golden tests: the full analysis of each fixture repository is compared with a committed
 * snapshot. Regenerate intentionally with UPDATE_GOLDEN=1 and review the diff.
 */
describe.each(['node-api', 'next-app', 'python-flask'])('analysis of fixture %s', (name) => {
  it('matches the golden result', async () => {
    const result = await analyzeSnapshot(await directorySource(join(fixtures, name)));
    const actual = `${JSON.stringify(result, null, 2)}\n`;
    const file = join(golden, `${name}.json`);
    if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
      await mkdir(golden, { recursive: true });
      await writeFile(file, actual);
    }
    expect(actual).toBe(await readFile(file, 'utf8'));
  });

  it('is deterministic', async () => {
    const source = await directorySource(join(fixtures, name));
    expect(await analyzeSnapshot({ ...source, entries: [...source.entries].reverse() })).toEqual(
      await analyzeSnapshot(source),
    );
  });

  it('gives the same result from cached file facts, reading only changed files', async () => {
    const source = await directorySource(join(fixtures, name));
    const store = new Map<string, FileFacts>();
    const key = (f: { path: string; blobSha: string }) => `${f.path}@${f.blobSha}`;
    const cache: FileFactsCache = {
      load: async (files) =>
        new Map(files.flatMap((f) => (store.has(key(f)) ? [[f.path, store.get(key(f))!]] : []))),
      save: async (facts) => {
        for (const f of facts) store.set(key(f), JSON.parse(JSON.stringify(f.facts)) as FileFacts);
      },
    };
    const fresh = await analyzeSnapshot(source);
    expect(await analyzeSnapshot(source, { cache })).toEqual(fresh);
    // Change one file's blob: only that file is read again.
    const changed = source.entries.find((e) => /\.(ts|js|py)$/.test(e.path))!;
    const reads: string[] = [];
    const next = {
      entries: source.entries.map((e) => (e === changed ? { ...e, blobSha: 'changed' } : e)),
      read: async (paths: string[]) => {
        reads.push(...paths);
        return source.read(paths);
      },
    };
    expect(await analyzeSnapshot(next, { cache })).toEqual(fresh);
    expect(reads).toEqual([changed.path]);
  });
});

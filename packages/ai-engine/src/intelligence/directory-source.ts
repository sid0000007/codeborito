import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FileSource, SnapshotEntry } from './types';

/** A FileSource over a plain directory. Used for fixtures and local experiments, not git. */
export async function directorySource(root: string): Promise<FileSource> {
  const entries: SnapshotEntry[] = [];
  async function walk(dir: string) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, item.name);
      if (item.isDirectory()) await walk(full);
      else if (item.isFile())
        entries.push({
          path: relative(root, full).split(sep).join('/'),
          bytes: (await stat(full)).size,
          blobSha: '',
        });
    }
  }
  await walk(root);
  return {
    entries,
    async read(paths) {
      const out = new Map<string, string>();
      for (const path of paths) out.set(path, await readFile(join(root, path), 'utf8'));
      return out;
    },
  };
}

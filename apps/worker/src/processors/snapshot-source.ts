import type { FileSource } from '@app/ai-engine';
import { snapshotFiles, type Database } from '@app/db';
import { readBlobs } from '@app/github';
import { eq } from 'drizzle-orm';

/** A FileSource over a recorded snapshot, reading blobs from the local bare clone. */
export async function snapshotSource(
  db: Database,
  dir: string,
  snapshotId: string,
): Promise<FileSource & { analysed: ReadonlySet<string> }> {
  const entries = await db
    .select({
      path: snapshotFiles.path,
      bytes: snapshotFiles.bytes,
      blobSha: snapshotFiles.blobSha,
      skipReason: snapshotFiles.skipReason,
    })
    .from(snapshotFiles)
    .where(eq(snapshotFiles.snapshotId, snapshotId));
  const blobByPath = new Map(entries.map((e) => [e.path, e.blobSha]));
  return {
    entries: entries.map(({ path, bytes, blobSha }) => ({ path, bytes, blobSha })),
    /** Paths analyzers were allowed to read (not binary, vendored, sensitive or too large). */
    analysed: new Set(entries.filter((e) => !e.skipReason).map((e) => e.path)),
    async read(paths) {
      const shas = paths.map((p) => blobByPath.get(p)).filter((s): s is string => Boolean(s));
      const blobs = await readBlobs(dir, shas);
      const out = new Map<string, string>();
      for (const path of paths) {
        const content = blobs.get(blobByPath.get(path) ?? '');
        if (content !== undefined) out.set(path, content);
      }
      return out;
    },
  };
}

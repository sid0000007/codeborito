import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client';
import { lectures, lessons } from './schema/learning';
import { repositorySnapshots, snapshotFiles } from './schema/intelligence';

/** Paths a lecture spec shows or cites (section code and sources). */
export function lecturePaths(spec: unknown): string[] {
  const s = spec as {
    sections?: { code?: { path?: string } | null }[];
    sources?: { path?: string }[];
  } | null;
  const paths = new Set<string>();
  for (const section of s?.sections ?? []) if (section.code?.path) paths.add(section.code.path);
  for (const source of s?.sources ?? []) if (source.path) paths.add(source.path);
  return [...paths].sort();
}

/** Of `paths`, those whose content differs between two snapshots (changed, added or removed). */
export async function changedPaths(
  db: Database,
  fromSnapshotId: string,
  toSnapshotId: string,
  paths: string[],
): Promise<string[]> {
  if (!paths.length || fromSnapshotId === toSnapshotId) return [];
  const rows = await db
    .select({
      snapshotId: snapshotFiles.snapshotId,
      path: snapshotFiles.path,
      blobSha: snapshotFiles.blobSha,
    })
    .from(snapshotFiles)
    .where(
      and(
        inArray(snapshotFiles.snapshotId, [fromSnapshotId, toSnapshotId]),
        inArray(snapshotFiles.path, paths),
      ),
    );
  const blob = (snapshotId: string, path: string) =>
    rows.find((r) => r.snapshotId === snapshotId && r.path === path)?.blobSha ?? null;
  return paths.filter((p) => blob(fromSnapshotId, p) !== blob(toSnapshotId, p));
}

export interface OutdatedLecture {
  lessonId: string;
  lectureId: string;
  lectureSnapshotId: string;
  changedPaths: string[];
}

/**
 * Lectures (the newest succeeded version of each active lesson) whose shown or cited code
 * changed between the snapshot they were written from and `snapshotId`.
 */
export async function outdatedLectures(
  db: Database,
  repositoryId: string,
  snapshotId: string,
  lessonId?: string,
): Promise<OutdatedLecture[]> {
  const rows = await db
    .selectDistinctOn([lectures.lessonId], {
      lessonId: lectures.lessonId,
      lectureId: lectures.id,
      status: lectures.status,
      snapshotId: lectures.snapshotId,
      spec: lectures.spec,
    })
    .from(lectures)
    .innerJoin(lessons, eq(lessons.id, lectures.lessonId))
    .where(
      and(
        eq(lessons.repositoryId, repositoryId),
        eq(lessons.status, 'active'),
        lessonId ? eq(lessons.id, lessonId) : sql`true`,
      ),
    )
    .orderBy(lectures.lessonId, desc(lectures.version));
  const out: OutdatedLecture[] = [];
  for (const r of rows) {
    if (r.status !== 'succeeded' || r.snapshotId === snapshotId) continue;
    const changed = await changedPaths(db, r.snapshotId, snapshotId, lecturePaths(r.spec));
    if (changed.length)
      out.push({
        lessonId: r.lessonId,
        lectureId: r.lectureId,
        lectureSnapshotId: r.snapshotId,
        changedPaths: changed,
      });
  }
  return out;
}

/** The repository's newest snapshot, if any. */
export async function latestSnapshot(db: Database, repositoryId: string) {
  const [row] = await db
    .select({ id: repositorySnapshots.id, commitSha: repositorySnapshots.commitSha })
    .from(repositorySnapshots)
    .where(eq(repositorySnapshots.repositoryId, repositoryId))
    .orderBy(desc(repositorySnapshots.createdAt))
    .limit(1);
  return row ?? null;
}

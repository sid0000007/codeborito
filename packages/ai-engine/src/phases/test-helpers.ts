import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSnapshot } from '../intelligence/analyze';
import { directorySource } from '../intelligence/directory-source';
import type { CommitInput } from './rules';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures');

export async function analyseFixture(name: string) {
  const source = await directorySource(join(fixtures, name));
  const result = await analyzeSnapshot(source);
  return { source, result };
}

/** Builds commits from [daysAgo, subject, files] tuples, relative to a fixed date. */
export function history(rows: [number, string, string[]][]): CommitInput[] {
  const now = Date.UTC(2026, 11, 20, 12);
  return rows.map(([daysAgo, subject, files], i) => ({
    sha: `${String(i).padStart(4, '0')}${'a'.repeat(36)}`,
    authoredAt: new Date(now - daysAgo * 86_400_000),
    subject,
    files,
  }));
}

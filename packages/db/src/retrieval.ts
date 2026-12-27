import { and, asc, cosineDistance, eq, gte, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from './client';
import { knowledgeChunks } from './schema/learning';

export interface ChunkHit {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  language: string | null;
  symbol: string | null;
  content: string;
  /** Fused score (higher is better); 0 for chunks found by evidence lookup. */
  score: number;
}

export interface SearchOptions {
  indexId: string;
  text: string;
  /** Query embedding; omit for full-text only. */
  vector?: number[] | null;
  limit?: number;
  /** How many candidates each retriever contributes before fusion. */
  candidates?: number;
  mode?: 'hybrid' | 'vector' | 'text';
}

const STOPWORDS = new Set(
  'the a an and or of to in for with on is it how what does do use using this that from by be are as at'.split(
    ' ',
  ),
);

/** Query terms for full-text search: identifiers split on case and punctuation. */
export function queryTerms(text: string): string[] {
  const terms = text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
  return [...new Set(terms)].slice(0, 32);
}

const columns = {
  id: knowledgeChunks.id,
  path: knowledgeChunks.path,
  startLine: knowledgeChunks.startLine,
  endLine: knowledgeChunks.endLine,
  language: knowledgeChunks.language,
  symbol: knowledgeChunks.symbol,
  content: knowledgeChunks.content,
};

/**
 * Hybrid retrieval over one index: a vector ranking (cosine) and a full-text ranking
 * (ts_rank_cd over OR-ed terms) combined with Reciprocal Rank Fusion.
 */
export async function searchChunks(db: Database, options: SearchOptions): Promise<ChunkHit[]> {
  const { indexId, limit = 10, candidates = 40, mode = 'hybrid' } = options;
  const lists: string[][] = [];
  const rows = new Map<string, Omit<ChunkHit, 'score'>>();

  const terms = queryTerms(options.text);
  if (mode !== 'vector' && terms.length) {
    const query = sql`to_tsquery('simple', ${terms.join(' | ')})`;
    const hits = await db
      .select(columns)
      .from(knowledgeChunks)
      .where(
        and(eq(knowledgeChunks.indexId, indexId), sql`${knowledgeChunks.searchVector} @@ ${query}`),
      )
      .orderBy(
        sql`ts_rank_cd(${knowledgeChunks.searchVector}, ${query}) desc`,
        asc(knowledgeChunks.id),
      )
      .limit(candidates);
    for (const h of hits) rows.set(h.id, h);
    lists.push(hits.map((h) => h.id));
  }

  if (mode !== 'text' && options.vector) {
    const vector = options.vector;
    const hits = await db.transaction(async (tx) => {
      // Filtered HNSW scans keep searching until enough rows match the filter.
      await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
      return tx
        .select(columns)
        .from(knowledgeChunks)
        .where(and(eq(knowledgeChunks.indexId, indexId), isNotNull(knowledgeChunks.embedding)))
        .orderBy(cosineDistance(knowledgeChunks.embedding, vector), asc(knowledgeChunks.id))
        .limit(candidates);
    });
    for (const h of hits) rows.set(h.id, h);
    lists.push(hits.map((h) => h.id));
  }

  const scores = new Map<string, number>();
  for (const list of lists)
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + rank + 1)));
  return [...scores]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([id, score]) => ({ ...rows.get(id)!, score }));
}

/** Chunks of an index that contain any of the given evidence lines, in evidence order. */
export async function chunksCovering(
  db: Database,
  indexId: string,
  refs: { path: string; startLine: number }[],
): Promise<ChunkHit[]> {
  if (!refs.length) return [];
  const hits = await db
    .select(columns)
    .from(knowledgeChunks)
    .where(
      and(
        eq(knowledgeChunks.indexId, indexId),
        inArray(knowledgeChunks.path, [...new Set(refs.map((r) => r.path))]),
        or(
          ...refs.map((r) =>
            and(
              eq(knowledgeChunks.path, r.path),
              lte(knowledgeChunks.startLine, r.startLine),
              gte(knowledgeChunks.endLine, r.startLine),
            ),
          ),
        ),
      ),
    );
  const order = (h: (typeof hits)[number]) =>
    refs.findIndex(
      (r) => r.path === h.path && h.startLine <= r.startLine && h.endLine >= r.startLine,
    );
  return hits.sort((a, b) => order(a) - order(b)).map((h) => ({ ...h, score: 0 }));
}

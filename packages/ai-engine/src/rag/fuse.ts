/**
 * Reciprocal Rank Fusion: combines ranked lists (best first) without comparing their scores.
 * `k` damps the advantage of the very top ranks (60 is the usual choice).
 */
export function reciprocalRankFusion<T extends string>(
  lists: T[][],
  k = 60,
): { id: T; score: number }[] {
  const scores = new Map<T, number>();
  for (const list of lists)
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  return [...scores]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

/** Recall@k and mean reciprocal rank of results against the relevant ids per query. */
export function retrievalMetrics(runs: { results: string[]; relevant: string[] }[], k: number) {
  let recall = 0;
  let mrr = 0;
  for (const { results, relevant } of runs) {
    const top = results.slice(0, k);
    recall += relevant.filter((r) => top.includes(r)).length / relevant.length;
    const first = results.findIndex((r) => relevant.includes(r));
    mrr += first === -1 ? 0 : 1 / (first + 1);
  }
  return { recallAtK: recall / runs.length, mrr: mrr / runs.length, queries: runs.length, k };
}

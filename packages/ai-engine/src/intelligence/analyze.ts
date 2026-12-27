import { CODE_LANGUAGES, buildInventory, looksBinary } from './inventory';
import { isManifestPath, parseManifest } from './manifests';
import { pathSignals, pythonSignals } from './signals/files';
import { aggregateSignals, type RawSignal } from './signals/raw';
import { extractScriptSignals, isScriptPath } from './signals/typescript';
import { detectTechnologies } from './technologies';
import {
  ANALYZER_VERSION,
  type AnalysisResult,
  type FileSource,
  type InventoryFile,
  type LanguageStat,
  type Manifest,
  type SkipReason,
} from './types';

/** What analysis learns from one file. It depends only on the file's path and content. */
export interface FileFacts {
  binary: boolean;
  /** Line count for code languages, else null. */
  lines: number | null;
  manifest: Manifest | null;
  signals: RawSignal[];
}

/**
 * Per-file results from earlier analyses, keyed by path and git blob, so a new commit only
 * reads and analyses the files that changed. Results are identical with or without it.
 */
export interface FileFactsCache {
  load(files: { path: string; blobSha: string }[]): Promise<Map<string, FileFacts>>;
  save(facts: { path: string; blobSha: string; facts: FileFacts }[]): Promise<void>;
}

export interface AnalyzeOptions {
  /** Files read per batch; bounds memory on large repositories. */
  batchSize?: number;
  onProgress?: (done: number, total: number) => void | Promise<void>;
  cache?: FileFactsCache;
}

/** Analyses one file's content. Pure. */
export function fileFacts(file: InventoryFile, content: string): FileFacts {
  if (looksBinary(content)) return { binary: true, lines: null, manifest: null, signals: [] };
  const signals = isScriptPath(file.path)
    ? extractScriptSignals(file.path, content)
    : file.language === 'Python'
      ? pythonSignals(file.path, content)
      : [];
  return {
    binary: false,
    lines: file.language && CODE_LANGUAGES.has(file.language) ? countLines(content) : null,
    manifest: isManifestPath(file.path) ? parseManifest(file.path, content) : null,
    signals,
  };
}

const countLines = (content: string) =>
  content.length === 0 ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0);

/**
 * Deterministic analysis of one snapshot: inventory, language statistics, manifests,
 * technologies and code signals. The same input always yields byte-identical output.
 */
export async function analyzeSnapshot(
  source: FileSource,
  { batchSize = 200, onProgress, cache }: AnalyzeOptions = {},
): Promise<AnalysisResult> {
  const files: InventoryFile[] = buildInventory(source.entries);
  const readable = files.filter((f) => f.skipReason === null);
  const languages = new Map<string, LanguageStat>();
  const manifests: Manifest[] = [];
  const raw: RawSignal[] = pathSignals(files);
  let analysedFiles = 0;

  const blobByPath = new Map(source.entries.map((e) => [e.path, e.blobSha]));
  const cached = cache
    ? await cache.load(readable.map((f) => ({ path: f.path, blobSha: blobByPath.get(f.path)! })))
    : new Map<string, FileFacts>();

  for (let i = 0; i < readable.length; i += batchSize) {
    const batch = readable.slice(i, i + batchSize);
    const contents = await source.read(batch.filter((f) => !cached.has(f.path)).map((f) => f.path));
    const computed: { path: string; blobSha: string; facts: FileFacts }[] = [];
    for (const file of batch) {
      let facts = cached.get(file.path);
      if (!facts) {
        const content = contents.get(file.path);
        if (content === undefined) continue;
        facts = fileFacts(file, content);
        computed.push({ path: file.path, blobSha: blobByPath.get(file.path)!, facts });
      }
      if (facts.binary) {
        file.skipReason = 'binary';
        continue;
      }
      analysedFiles++;
      if (facts.lines !== null && file.language) {
        const stat = languages.get(file.language) ?? {
          language: file.language,
          files: 0,
          lines: 0,
          bytes: 0,
        };
        stat.files++;
        stat.lines += facts.lines;
        stat.bytes += file.bytes;
        languages.set(file.language, stat);
      }
      if (facts.manifest) manifests.push(facts.manifest);
      raw.push(...facts.signals);
    }
    if (cache && computed.length) await cache.save(computed);
    await onProgress?.(Math.min(i + batchSize, readable.length), readable.length);
  }

  const languageStats = [...languages.values()].sort(
    (a, b) => b.lines - a.lines || a.language.localeCompare(b.language),
  );
  const skipped: Partial<Record<SkipReason, number>> = {};
  for (const f of files) if (f.skipReason) skipped[f.skipReason] = (skipped[f.skipReason] ?? 0) + 1;
  manifests.sort((a, b) => a.path.localeCompare(b.path));

  const kindsByFile = new Map<string, Set<string>>();
  for (const r of raw) {
    const set = kindsByFile.get(r.evidence.path) ?? new Set<string>();
    set.add(r.kind);
    kindsByFile.set(r.evidence.path, set);
  }
  const fileKinds: Record<string, string[]> = {};
  for (const path of [...kindsByFile.keys()].sort())
    fileKinds[path] = [...kindsByFile.get(path)!].sort();

  return {
    fileKinds,
    summary: {
      analyzerVersion: ANALYZER_VERSION,
      fileCount: files.length,
      totalBytes: files.reduce((sum, f) => sum + f.bytes, 0),
      analysedFiles,
      skipped,
      languages: languageStats,
      manifests,
    },
    files,
    technologies: detectTechnologies(manifests, files, languageStats),
    signals: aggregateSignals(raw),
  };
}

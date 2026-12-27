/** Bump when analyzer output changes; stored per analysis run so results stay reproducible. */
export const ANALYZER_VERSION = 3;

export interface Evidence {
  path: string;
  startLine: number;
  endLine: number;
}

/** A file as listed in the snapshot's tree. Content is read on demand. */
export interface SnapshotEntry {
  path: string;
  bytes: number;
  blobSha: string;
}

/** Read access to one commit's files, independent of where they are stored (git, fixtures). */
export interface FileSource {
  entries: readonly SnapshotEntry[];
  /** Returns UTF-8 contents for the requested paths. Missing paths are omitted. */
  read(paths: readonly string[]): Promise<Map<string, string>>;
}

export type SkipReason = 'vendored' | 'binary' | 'sensitive' | 'too-large' | 'generated';

export interface InventoryFile {
  path: string;
  bytes: number;
  language: string | null;
  skipReason: SkipReason | null;
}

export interface LanguageStat {
  language: string;
  files: number;
  lines: number;
  bytes: number;
}

export interface ManifestDependency {
  name: string;
  version: string | null;
  scope: 'runtime' | 'dev';
  line: number;
}

export interface Manifest {
  path: string;
  ecosystem: 'npm' | 'pypi' | 'go' | 'cargo' | 'rubygems';
  name: string | null;
  dependencies: ManifestDependency[];
}

export type TechnologyCategory =
  | 'language'
  | 'framework'
  | 'frontend'
  | 'backend'
  | 'database'
  | 'orm'
  | 'auth'
  | 'queue'
  | 'cache'
  | 'testing'
  | 'validation'
  | 'build'
  | 'infrastructure'
  | 'ci'
  | 'ai'
  | 'observability';

export interface Technology {
  key: string;
  name: string;
  category: TechnologyCategory;
  version: string | null;
  confidence: number;
  evidence: Evidence[];
}

/**
 * A deterministic fact about how the code is built: "this repo declares HTTP routes", "uses a
 * job queue". `kind` is the engineering concern; `key` narrows it (e.g. kind http.route, key
 * fastify). Phase detection scores phases from these.
 */
export interface Signal {
  kind: string;
  key: string;
  occurrences: number;
  confidence: number;
  evidence: Evidence[];
}

export interface AnalysisSummary {
  analyzerVersion: number;
  fileCount: number;
  totalBytes: number;
  analysedFiles: number;
  skipped: Partial<Record<SkipReason, number>>;
  languages: LanguageStat[];
  manifests: Manifest[];
}

export interface AnalysisResult {
  summary: AnalysisSummary;
  files: InventoryFile[];
  technologies: Technology[];
  signals: Signal[];
  /** Signal kinds found in each file (files with none are omitted). Maps commits to concerns. */
  fileKinds: Record<string, string[]>;
}

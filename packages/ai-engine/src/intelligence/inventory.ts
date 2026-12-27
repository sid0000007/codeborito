import type { InventoryFile, SkipReason, SnapshotEntry } from './types';

/** Files larger than this are listed but never read. */
export const MAX_ANALYSED_FILE_BYTES = 512 * 1024;

const VENDORED_SEGMENTS = new Set([
  'node_modules',
  'vendor',
  'bower_components',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.turbo',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.gradle',
]);

const GENERATED_FILES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'poetry.lock',
  'Cargo.lock',
  'Gemfile.lock',
  'go.sum',
  'composer.lock',
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff', 'psd', 'avif',
  'mp3', 'mp4', 'wav', 'ogg', 'webm', 'mov', 'avi', 'flac',
  'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'jar', 'war',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'class', 'pyc', 'wasm',
  'sqlite', 'db',
]); // prettier-ignore

/**
 * Secrets never leave the snapshot: these files are listed (so their presence is known) but
 * their contents are never read, analysed, or later sent to a model.
 */
export function isSensitivePath(path: string): boolean {
  const name = path.split('/').pop()!.toLowerCase();
  if (name === '.env.example' || name === '.env.sample' || name === '.env.template') return false;
  return (
    name === '.env' ||
    name.startsWith('.env.') ||
    name.endsWith('.pem') ||
    name.endsWith('.key') ||
    name.endsWith('.p12') ||
    name.endsWith('.pfx') ||
    name.endsWith('.keystore') ||
    name === 'id_rsa' ||
    name === 'id_ed25519' ||
    name === '.npmrc' ||
    name === '.pypirc' ||
    name === '.netrc' ||
    name.includes('credentials') ||
    name.includes('secret')
  );
}

const LANGUAGES: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript',
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin',
  swift: 'Swift', cs: 'C#', php: 'PHP', c: 'C', h: 'C', cpp: 'C++', hpp: 'C++', cc: 'C++',
  scala: 'Scala', ex: 'Elixir', exs: 'Elixir', dart: 'Dart', lua: 'Lua',
  sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell',
  html: 'HTML', css: 'CSS', scss: 'SCSS', sass: 'SCSS', less: 'Less',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro',
  md: 'Markdown', mdx: 'Markdown', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML',
  prisma: 'Prisma', graphql: 'GraphQL', gql: 'GraphQL', proto: 'Protocol Buffers',
}; // prettier-ignore

const SPECIAL_FILES: Record<string, string> = {
  Dockerfile: 'Dockerfile',
  Makefile: 'Makefile',
  Gemfile: 'Ruby',
  Rakefile: 'Ruby',
};

export function extensionOf(path: string): string {
  const name = path.split('/').pop()!;
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function languageOf(path: string): string | null {
  const name = path.split('/').pop()!;
  if (SPECIAL_FILES[name]) return SPECIAL_FILES[name];
  if (name.startsWith('Dockerfile.')) return 'Dockerfile';
  return LANGUAGES[extensionOf(path)] ?? null;
}

/** Languages that count as source code in language statistics (not docs or config). */
export const CODE_LANGUAGES = new Set(
  Object.values(LANGUAGES).filter((l) => !['Markdown', 'JSON', 'YAML', 'TOML'].includes(l)),
);

export function skipReason(entry: SnapshotEntry): SkipReason | null {
  const segments = entry.path.split('/');
  if (segments.slice(0, -1).some((s) => VENDORED_SEGMENTS.has(s))) return 'vendored';
  if (isSensitivePath(entry.path)) return 'sensitive';
  const name = segments.at(-1)!;
  if (GENERATED_FILES.has(name) || name.endsWith('.min.js') || name.endsWith('.map'))
    return 'generated';
  if (BINARY_EXTENSIONS.has(extensionOf(entry.path))) return 'binary';
  if (entry.bytes > MAX_ANALYSED_FILE_BYTES) return 'too-large';
  return null;
}

export function buildInventory(entries: readonly SnapshotEntry[]): InventoryFile[] {
  return [...entries]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => ({
      path: e.path,
      bytes: e.bytes,
      language: languageOf(e.path),
      skipReason: skipReason(e),
    }));
}

/** A NUL byte in the first 8 KB is git's own heuristic for binary content. */
export function looksBinary(content: string): boolean {
  return content.slice(0, 8000).includes('\u0000');
}

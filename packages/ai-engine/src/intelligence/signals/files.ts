import type { InventoryFile } from '../types';
import type { RawSignal } from './raw';

const STRUCTURE = 0.9;
const at = (path: string, kind: string, key: string, line = 1): RawSignal => ({
  kind,
  key,
  strength: STRUCTURE,
  evidence: { path, startLine: line, endLine: line },
});

/** Signals implied by where files are and what they are called, for any language. */
export function pathSignals(files: readonly InventoryFile[]): RawSignal[] {
  const out: RawSignal[] = [];
  for (const { path, skipReason } of files) {
    if (skipReason === 'vendored') continue;
    const name = path.split('/').pop()!;
    if (
      /(^|\/)(migrations?|drizzle|alembic\/versions|db\/migrate)\/[^/]+\.(sql|py|rb|[jt]s)$/.test(
        path,
      )
    )
      out.push(at(path, 'db.migration', 'migration-files'));
    if (/(^|\/)schema\.prisma$/.test(path)) out.push(at(path, 'db.schema', 'prisma'));
    if (/^Dockerfile(\..+)?$/.test(name)) out.push(at(path, 'infra.container', 'docker'));
    if (/^(docker-)?compose(\..+)?\.ya?ml$/.test(name))
      out.push(at(path, 'infra.compose', 'docker-compose'));
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path))
      out.push(at(path, 'ci.pipeline', 'github-actions'));
    if (path === '.gitlab-ci.yml') out.push(at(path, 'ci.pipeline', 'gitlab-ci'));
    if (
      path === 'pnpm-workspace.yaml' ||
      path === 'turbo.json' ||
      path === 'lerna.json' ||
      path === 'nx.json'
    )
      out.push(at(path, 'architecture.monorepo', 'workspaces'));
    if (/\.tf$/.test(name)) out.push(at(path, 'infra.iac', 'terraform'));
    if (/^\.env\.(example|sample|template)$/.test(name))
      out.push(at(path, 'config.env', 'env-template'));
    if (/^(test_.+|.+_test)\.py$/.test(name)) out.push(at(path, 'testing.unit', 'pytest'));
    if (/_test\.go$/.test(name)) out.push(at(path, 'testing.unit', 'go-test'));
    if (/_spec\.rb$/.test(name)) out.push(at(path, 'testing.unit', 'rspec'));
    if (/^(README|CONTRIBUTING)(\.md)?$/i.test(name) && !path.includes('/'))
      out.push(at(path, 'docs.readme', 'readme'));
    if (/^docs?\/.+\.mdx?$/.test(path)) out.push(at(path, 'docs.project', 'docs-folder'));
    if (/^openapi\.(ya?ml|json)$|^swagger\.(ya?ml|json)$/.test(name))
      out.push(at(path, 'http.contract', 'openapi'));
  }
  return out;
}

const PY_PATTERNS: [RegExp, string, string][] = [
  [
    /^\s*@(?:app|bp|blueprint|router|api)\.(route|get|post|put|patch|delete)\(\s*['"]\//,
    'http.route',
    'python-decorator',
  ],
  [/^\s*(?:from|import)\s+flask\b/, 'http.server', 'flask'],
  [/^\s*(?:from|import)\s+fastapi\b/, 'http.server', 'fastapi'],
  [/^\s*(?:from|import)\s+django\b/, 'http.server', 'django'],
  [/^\s*(?:from|import)\s+sqlalchemy\b/, 'db.orm', 'sqlalchemy'],
  [/^\s*class\s+\w+\((?:db\.)?(?:Model|Base|DeclarativeBase)\)/, 'db.schema', 'python-model'],
  [/^\s*(?:from|import)\s+celery\b/, 'jobs.queue', 'celery'],
  [/^\s*(?:from|import)\s+redis\b/, 'cache.redis', 'redis'],
  [/^\s*(?:from|import)\s+pydantic\b/, 'validation.schema', 'pydantic'],
  [/^\s*(?:from|import)\s+(jwt|jose)\b/, 'auth.token', 'jwt'],
  [/^\s*def\s+test_\w+\(/, 'testing.unit', 'pytest'],
  [/os\.environ(?:\.get)?\b|os\.getenv\(/, 'config.env', 'os-environ'],
  [/^\s*(?:from|import)\s+(requests|httpx)\b/, 'http.client', 'python-http'],
];

/** Line-based signals for Python, the most common non-JS language in learner repositories. */
export function pythonSignals(path: string, content: string): RawSignal[] {
  const out: RawSignal[] = [];
  content.split('\n').forEach((line, i) => {
    for (const [pattern, kind, key] of PY_PATTERNS) {
      if (pattern.test(line)) {
        const strength = /^\s*(from|import)\s/.test(line) ? 0.7 : STRUCTURE;
        out.push({ kind, key, strength, evidence: { path, startLine: i + 1, endLine: i + 1 } });
      }
    }
  });
  return out;
}

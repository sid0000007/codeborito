import type { Manifest, ManifestDependency } from './types';

type Parser = (path: string, content: string) => Manifest | null;

const lineOf = (lines: string[], needle: RegExp, fallback = 1) => {
  const index = lines.findIndex((l) => needle.test(l));
  return index === -1 ? fallback : index + 1;
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const packageJson: Parser = (path, content) => {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  const pkg = json as Record<string, unknown>;
  const lines = content.split('\n');
  const dependencies: ManifestDependency[] = [];
  for (const [field, scope] of [
    ['dependencies', 'runtime'],
    ['peerDependencies', 'runtime'],
    ['optionalDependencies', 'runtime'],
    ['devDependencies', 'dev'],
  ] as const) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
      if (dependencies.some((d) => d.name === name)) continue;
      dependencies.push({
        name,
        version: typeof version === 'string' ? version : null,
        scope,
        line: lineOf(lines, new RegExp(`"${escape(name)}"\\s*:`)),
      });
    }
  }
  return {
    path,
    ecosystem: 'npm',
    name: typeof pkg.name === 'string' ? pkg.name : null,
    dependencies,
  };
};

const PEP508 = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([<>=!~^][^;#\s]*)?/;

const requirementsTxt: Parser = (path, content) => {
  const dependencies: ManifestDependency[] = [];
  content.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('-')) return;
    const match = PEP508.exec(line);
    if (match)
      dependencies.push({
        name: match[1]!.toLowerCase(),
        version: match[2] ?? null,
        scope: /dev|test/i.test(path) ? 'dev' : 'runtime',
        line: i + 1,
      });
  });
  return { path, ecosystem: 'pypi', name: null, dependencies };
};

/** Minimal TOML reading: enough for [project] dependencies and Poetry/Cargo dependency tables. */
const pyprojectToml: Parser = (path, content) => {
  const lines = content.split('\n');
  const dependencies: ManifestDependency[] = [];
  let section = '';
  let inArray = false;
  let name: string | null = null;
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      section = header[1]!;
      inArray = false;
      return;
    }
    if (section === 'project' || section === 'tool.poetry') {
      const n = /^name\s*=\s*"([^"]+)"/.exec(line);
      if (n) name = n[1]!;
    }
    if (section === 'project' && /^(dependencies|optional-dependencies)\s*=\s*\[/.test(line))
      inArray = !line.includes(']');
    const scope = /dev|test/.test(section) ? 'dev' : 'runtime';
    if (section === 'project' && (inArray || /^dependencies\s*=\s*\[.*\]/.test(line))) {
      for (const quoted of line.matchAll(/"([^"]+)"/g)) {
        const m = PEP508.exec(quoted[1]!);
        if (m)
          dependencies.push({
            name: m[1]!.toLowerCase(),
            version: m[2] ?? null,
            scope: 'runtime',
            line: i + 1,
          });
      }
      if (line.includes(']')) inArray = false;
      return;
    }
    if (/^tool\.poetry\.(group\.[^.]+\.)?(dev-)?dependencies$/.test(section)) {
      const m = /^([A-Za-z0-9._-]+)\s*=\s*(?:"([^"]*)"|\{.*?version\s*=\s*"([^"]*)")?/.exec(line);
      if (m && m[1] !== 'python')
        dependencies.push({
          name: m[1]!.toLowerCase(),
          version: m[2] ?? m[3] ?? null,
          scope,
          line: i + 1,
        });
    }
  });
  return { path, ecosystem: 'pypi', name, dependencies };
};

const goMod: Parser = (path, content) => {
  const dependencies: ManifestDependency[] = [];
  let name: string | null = null;
  let inBlock = false;
  content.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, '').trim();
    const mod = /^module\s+(\S+)/.exec(line);
    if (mod) name = mod[1]!;
    if (/^require\s*\($/.test(line)) return void (inBlock = true);
    if (inBlock && line === ')') return void (inBlock = false);
    const m = (inBlock ? /^(\S+)\s+(\S+)/ : /^require\s+(\S+)\s+(\S+)/).exec(line);
    if (m && (inBlock || line.startsWith('require')))
      dependencies.push({ name: m[1]!, version: m[2]!, scope: 'runtime', line: i + 1 });
  });
  return { path, ecosystem: 'go', name, dependencies };
};

const cargoToml: Parser = (path, content) => {
  const dependencies: ManifestDependency[] = [];
  let section = '';
  let name: string | null = null;
  content.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) return void (section = header[1]!);
    if (section === 'package') {
      const n = /^name\s*=\s*"([^"]+)"/.exec(line);
      if (n) name = n[1]!;
    }
    if (section === 'dependencies' || section === 'dev-dependencies') {
      const m = /^([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|\{.*?version\s*=\s*"([^"]*)")?/.exec(line);
      if (m)
        dependencies.push({
          name: m[1]!,
          version: m[2] ?? m[3] ?? null,
          scope: section === 'dependencies' ? 'runtime' : 'dev',
          line: i + 1,
        });
    }
  });
  return { path, ecosystem: 'cargo', name, dependencies };
};

const gemfile: Parser = (path, content) => {
  const dependencies: ManifestDependency[] = [];
  let devGroup = false;
  content.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (/^group\b.*(:development|:test)/.test(line)) devGroup = true;
    if (line === 'end') devGroup = false;
    const m = /^gem\s+['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/.exec(line);
    if (m)
      dependencies.push({
        name: m[1]!,
        version: m[2] ?? null,
        scope: devGroup ? 'dev' : 'runtime',
        line: i + 1,
      });
  });
  return { path, ecosystem: 'rubygems', name: null, dependencies };
};

const PARSERS: Record<string, Parser> = {
  'package.json': packageJson,
  'requirements.txt': requirementsTxt,
  'requirements-dev.txt': requirementsTxt,
  'pyproject.toml': pyprojectToml,
  'go.mod': goMod,
  'Cargo.toml': cargoToml,
  Gemfile: gemfile,
};

export function isManifestPath(path: string): boolean {
  return path.split('/').pop()! in PARSERS;
}

export function parseManifest(path: string, content: string): Manifest | null {
  const parser = PARSERS[path.split('/').pop()!];
  return parser ? parser(path, content) : null;
}

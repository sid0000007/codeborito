// Builds the publishable `codeborito` package into apps/cli/.pack/ and packs it with npm.
//
//   node scripts/pack.mjs            build + pack (tarball in apps/cli/.pack/)
//   node scripts/pack.mjs --no-web   reuse the last panel build
//
// The package holds: dist/index.js (CLI + engine, workspace code inlined), drizzle/ (migrations),
// web/ (the Next.js panel's standalone server, its runtime in web/vendor). Third-party imports of the bundle become dependencies at
// the versions installed in this workspace; lesson-video packages become optional peers.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(cli, '../..');
const web = join(root, 'apps/web');
const out = join(cli, '.pack');
const stage = join(out, 'codeborito');
const skipWeb = process.argv.includes('--no-web');
const pnpm = ['-y', 'pnpm@9.15.9'];
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

/** Lesson videos: optional, installed by the learner. */
const VIDEO = ['kokoro-js', '@resvg/resvg-js', 'ffmpeg-static'];

console.log('› bundling the CLI');
run('npx', [...pnpm, 'exec', 'tsup'], { cwd: cli });
if (!skipWeb) {
  console.log('› building the panel (Next.js standalone)');
  run('npx', [...pnpm, 'exec', 'next', 'build'], {
    cwd: web,
    env: { ...process.env, NEXT_STANDALONE: '1', NEXT_DIST_DIR: '.next/cli' },
  });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(join(cli, 'dist'), join(stage, 'dist'), { recursive: true });
cpSync(join(root, 'packages/db/drizzle'), join(stage, 'drizzle'), { recursive: true });
// The panel's server and build. Its traced runtime (a trimmed next, react, react-dom, …) ships
// flat in web/vendor, found through NODE_PATH: npm never packs folders named node_modules, and
// pnpm's are symlinks. sharp (image optimisation, platform-specific) is left out: unused.
const standalone = join(web, '.next/cli/standalone');
cpSync(standalone, join(stage, 'web'), {
  recursive: true,
  filter: (src) => !src.split(/[\\/]/).includes('node_modules'),
});
cpSync(join(web, '.next/cli/static'), join(stage, 'web/apps/web/.next/cli/static'), {
  recursive: true,
});
const SKIP = /^(sharp|@img\/|detect-libc|semver)/;
const vendored = new Map();
const store = join(standalone, 'node_modules/.pnpm');
for (const entry of readdirSync(store)) {
  const modules = join(store, entry, 'node_modules');
  if (!existsSync(modules)) continue;
  for (const top of readdirSync(modules)) {
    const names = top.startsWith('@')
      ? readdirSync(join(modules, top)).map((n) => `${top}/${n}`)
      : [top];
    for (const name of names) {
      const dir = join(modules, name);
      if (lstatSync(dir).isSymbolicLink() || SKIP.test(name)) continue; // a dependency link
      if (vendored.has(name)) throw new Error(`two versions of ${name} in the panel runtime`);
      vendored.set(name, dir);
    }
  }
}
for (const [name, dir] of vendored)
  cpSync(dir, join(stage, 'web/vendor', name), { recursive: true, dereference: true });
console.log(`  vendored ${[...vendored.keys()].sort().join(', ')}`);
if (existsSync(join(web, 'public')))
  cpSync(join(web, 'public'), join(stage, 'web/apps/web/public'), { recursive: true });
// Dependencies: the bundle's bare imports, at the versions installed here.
const bundle = readFileSync(join(stage, 'dist/index.js'), 'utf8');
const specifiers = new Set(
  [
    // static imports at the start of a line, and dynamic import("name")
    ...bundle.matchAll(/^import\s[^;]*?from\s*["']([^"']+)["']/gm),
    ...bundle.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
  ]
    .map((m) => m[1])
    .filter((s) => /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+(\/.*)?$/.test(s)),
);
const builtins = new Set(builtinModules);
const names = new Set(
  [...specifiers]
    .filter((s) => !s.startsWith('node:') && !builtins.has(s.split('/')[0]))
    .map((s) => (s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0])),
);
const searchDirs = [
  'apps/cli',
  'apps/web',
  'apps/api',
  'apps/worker',
  ...['ai-engine', 'db', 'diagram-engine', 'github', 'shared', 'simulation-engine', 'video'].map(
    (p) => `packages/${p}`,
  ),
  '.',
].map((d) => join(root, d, 'node_modules'));
const versionOf = (name) => {
  for (const dir of searchDirs) {
    const pkg = join(dir, name, 'package.json');
    if (existsSync(pkg)) return JSON.parse(readFileSync(pkg, 'utf8')).version;
  }
  throw new Error(`can't find an installed version of ${name}`);
};
const dependencies = {};
const peerDependencies = {};
for (const name of [...names].sort()) {
  (VIDEO.includes(name) ? peerDependencies : dependencies)[name] = `^${versionOf(name)}`;
}
for (const name of VIDEO) peerDependencies[name] ??= `^${versionOf(name)}`;

const cliPkg = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
writeFileSync(
  join(stage, 'package.json'),
  `${JSON.stringify(
    {
      name: 'codeborito',
      version: cliPkg.version,
      description: cliPkg.description,
      type: 'module',
      bin: { codeborito: 'dist/index.js' },
      engines: { node: '>=22.12' },
      files: ['dist', 'drizzle', 'web', 'README.md'],
      license: 'UNLICENSED',
      dependencies,
      peerDependencies,
      peerDependenciesMeta: Object.fromEntries(VIDEO.map((n) => [n, { optional: true }])),
    },
    null,
    2,
  )}\n`,
);
cpSync(join(cli, 'PACKAGE_README.md'), join(stage, 'README.md'));

console.log('› packing');
const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', out], {
  cwd: stage,
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .at(-1);
console.log(`\n${join(out, tarball)}`);

// Installs the packed tarball into a brand-new git project (outside this workspace), starts
// `codeborito`, signs in with the one-time link, loads the panel, and checks that a new commit
// is picked up. Needs network access for `npm install`; no AI is used.
//
//   node scripts/pack.mjs && node scripts/smoke.mjs [path/to/codeborito-x.y.z.tgz]
import { execFileSync, spawn } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tarball =
  process.argv[2] ??
  join(
    cli,
    '.pack',
    readdirSync(join(cli, '.pack')).find((f) => f.endsWith('.tgz')),
  );
const dir = mkdtempSync(join(tmpdir(), 'codeborito-smoke-'));
const git = (...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    {
      cwd: dir,
      encoding: 'utf8',
    },
  ).trim();
const step = (m) => console.log(`› ${m}`);
const port = await new Promise((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
const base = `http://127.0.0.1:${port}`;
let child;

try {
  step(`project in ${dir}`);
  writeFileSync(join(dir, 'package.json'), '{"name":"smoke-app","private":true}\n');
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'src/auth.js'),
    'export const requireUser = (t) => { if (!t) throw 401; };\n',
  );
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');

  step(`npm install ${tarball}`);
  execFileSync('npm', ['install', '-D', tarball, '--no-audit', '--no-fund', '--silent'], {
    cwd: dir,
    stdio: 'inherit',
  });

  step('codeborito');
  child = spawn('npx', ['codeborito', '--no-open', '--port', String(port)], { cwd: dir });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const link = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`no sign-in link:\n${output}`)), 90_000);
    const check = setInterval(() => {
      const match = /http:\/\/127\.0\.0\.1:\d+\/api\/v1\/auth\/local\?code=[\w-]+/.exec(output);
      if (match) {
        clearTimeout(timer);
        clearInterval(check);
        done(match[0]);
      }
    }, 200);
    child.once('exit', () => fail(new Error(`codeborito exited:\n${output}`)));
  });

  const signIn = await fetch(link, { redirect: 'manual' });
  if (signIn.status !== 302) throw new Error(`sign-in returned ${signIn.status}`);
  const cookie = signIn.headers.get('set-cookie').split(';')[0];
  const get = (path) => fetch(`${base}${path}`, { headers: { cookie } });
  const page = await get('/repositories');
  const html = await page.text();
  if (page.status !== 200) throw new Error(`panel returned ${page.status}`);
  const css = /\/_next\/static\/[^"]+\.css/.exec(html)?.[0];
  if (!css || (await get(css)).status !== 200) throw new Error('panel assets are missing');
  step('panel and assets load');

  const latest = async () =>
    (await (await get('/api/v1/repositories')).json()).data[0]?.latestSnapshot?.commitSha;
  const waitFor = async (sha) => {
    for (let i = 0; i < 150; i++) {
      if ((await latest()) === sha) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`commit ${sha.slice(0, 7)} was not synced`);
  };
  await waitFor(git('rev-parse', 'HEAD'));
  step('first commit synced');
  appendFileSync(join(dir, 'src/auth.js'), '// second\n');
  git('commit', '-qam', 'second');
  await waitFor(git('rev-parse', 'HEAD'));
  step('new commit synced');
  if (
    !git('status', '--porcelain')
      .split('\n')
      .every((l) => !l.includes('.codeborito'))
  )
    throw new Error('.codeborito/ shows up in git status');
  console.log('\nsmoke test passed');
} catch (error) {
  console.error(`\nsmoke test FAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
  }
  rmSync(dir, { recursive: true, force: true });
}

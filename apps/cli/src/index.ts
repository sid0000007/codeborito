import { checkAi } from '@app/ai-engine';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { aiFromSettings, privacyNote } from './ai';
import { startEngine } from './engine';
import { acquireLock } from './lock';
import { excludeDataDir, ProjectError, resolveProject } from './project';
import { loadSettings } from './settings';

const HELP = `codeborito: learn engineering from your own codebase, on your machine.

Usage
  codeborito [dir]          Open the learning panel for the git repository in dir (default: .)
  codeborito doctor [dir]   Check git and your AI settings

Options
  -p, --port <n>   Port for the panel (default 4321, on 127.0.0.1 only)
  --no-open        Don't open the browser
  --verbose        Show engine logs
  -h, --help       Show this help

AI (in your shell or the project's .env / .env.local)
  CODEBORITO_AI_PROVIDER         openrouter | openai | ollama | lmstudio | custom
  CODEBORITO_AI_API_KEY          key for openrouter / openai (not needed for local models)
  CODEBORITO_AI_MODEL            chat model (each provider has a default)
  CODEBORITO_AI_EMBEDDING_MODEL  embedding model, or "none" for keyword search only
  CODEBORITO_AI_BASE_URL         server URL (required for custom)

  Local example:     CODEBORITO_AI_PROVIDER=ollama   (after: ollama pull <model>)
  Frontier example:  CODEBORITO_AI_PROVIDER=openrouter CODEBORITO_AI_API_KEY=sk-or-...

Lesson videos (optional, about 100 MB with the voice model)
  npm install -D kokoro-js @resvg/resvg-js ffmpeg-static     (CODEBORITO_VIDEO=off to disable)

Data stays in <repo>/.codeborito/ (kept out of git automatically).`;

const out = (line = '') => process.stdout.write(`${line}\n`);
const fail = (message: string): never => {
  process.stderr.write(`codeborito: ${message}\n`);
  process.exit(1);
};

function openBrowser(url: string) {
  const [cmd, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['cmd', '/c', 'start', '""', url]
        : ['xdg-open', url];
  spawn(cmd!, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref();
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', short: 'p', default: '4321' },
      open: { type: 'boolean', default: true },
      'no-open': { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    out(HELP);
    return;
  }
  const [first, second] = positionals;
  const command = first === 'doctor' ? 'doctor' : 'start';
  const dir = (command === 'doctor' ? second : first) ?? '.';

  const project = await resolveProject(dir);
  const settings = loadSettings(project.root);
  const ai = aiFromSettings(settings);

  if (command === 'doctor') {
    out(`Project  ${project.name} (${project.root}), following ${project.branch}`);
    out(privacyNote(ai));
    if (!ai.config) return;
    const report = await checkAi(ai.config);
    out(
      `Model     ${report.llm.ok ? 'ok' : 'FAILED'}  ${report.llm.ok ? `${report.llm.latencyMs} ms` : report.llm.error}`,
    );
    out(
      `Embedding ${report.embeddings.ok ? 'ok' : 'FAILED'}  ${report.embeddings.ok ? `${report.embeddings.dimensions ?? ''} dims` : report.embeddings.error}`,
    );
    if (!report.ok) process.exitCode = 1;
    return;
  }

  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`invalid port ${values.port}`);
  mkdirSync(project.dataDir, { recursive: true });
  await excludeDataDir(project);
  const lock = acquireLock(project.dataDir, `http://127.0.0.1:${port}`);
  if ('runningAt' in lock) {
    out(`codeborito is already running for ${project.name}: ${lock.runningAt}`);
    return;
  }

  out(`codeborito · ${project.name} · following ${project.branch}`);
  out(privacyNote(ai));
  out('Starting…');
  let engine: Awaited<ReturnType<typeof startEngine>>;
  try {
    engine = await startEngine({
      project,
      settings,
      port,
      logLevel: values.verbose ? 'info' : 'warn',
    });
  } catch (error) {
    lock.release();
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
      fail(`port ${port} is in use; try --port ${port + 1}`);
    throw error;
  }
  const link = engine.signInUrl();
  out(`\nPanel  ${engine.url}`);
  out(`Open   ${link}`);
  out('       (one-time link; run codeborito again for a new one)\n');
  if (engine.videoMissing.length)
    out(
      `Lesson videos are off. To turn them on: npm install -D ${engine.videoMissing.join(' ')}\n`,
    );
  out('Watching for new commits. Press Ctrl+C to stop.');
  if (values.open && !values['no-open']) openBrowser(link);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    out('\nStopping…');
    await engine.close().catch(() => {});
    lock.release();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}

main().catch((error: unknown) => {
  if (error instanceof ProjectError) fail(error.message);
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});

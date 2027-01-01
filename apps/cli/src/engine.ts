import { buildApp } from '@app/api/app';
import { localLoginCodes } from '@app/api/local-login';
import {
  enqueueJob,
  githubInstallations,
  projects,
  repositories,
  repositoryConfiguration,
  syncDedupeKey,
  users,
  type Database,
} from '@app/db';
import { createLocalDatabase } from '@app/db/local';
import { createLogger, type Logger } from '@app/shared/node';
import { filesystemStorage } from '@app/video/storage';
import { seedCatalog } from '@app/worker/catalog';
import { createJobHandlers } from '@app/worker/handlers';
import { createMemoryJobEvents, startLocalRunner } from '@app/worker/local';
import { pollRepositories } from '@app/worker/poller';
import { eq } from 'drizzle-orm';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  request as httpRequest,
  type ServerResponse,
} from 'node:http';
import { type AddressInfo, createServer as createNetServer } from 'node:net';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiFromSettings, type LocalAi } from './ai';
import { videoAddon } from './video';
import type { LocalProject } from './project';

export interface EngineOptions {
  project: LocalProject;
  settings: Record<string, string | undefined>;
  port: number;
  /** How often to look for new commits. */
  watchMs?: number;
  logLevel?: 'debug' | 'info' | 'warn' | 'error';
  /** Serve the web panel (off in tests: API only). */
  web?: boolean;
}

export interface Engine {
  url: string;
  /** A fresh one-time sign-in link to the panel. */
  signInUrl(): string;
  ai: LocalAi;
  /** Video packages still missing (empty when lesson videos are on). */
  videoMissing: string[];
  repositoryId: string;
  db: Database;
  logger: Logger;
  /** Resolves when no job is running (tests). */
  idle(): Promise<void>;
  close(): Promise<void>;
}

/** The single local learner, project and repository (no GitHub: ids are 0). */
async function ensureLearner(db: Database, project: LocalProject) {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ githubUserId: 0, login: userInfo().username || 'you' })
      .onConflictDoUpdate({
        target: users.githubUserId,
        set: { login: userInfo().username || 'you' },
      })
      .returning();
    let [proj] = await tx.select().from(projects).where(eq(projects.ownerId, user!.id)).limit(1);
    proj ??= (
      await tx.insert(projects).values({ ownerId: user!.id, name: project.name }).returning()
    )[0];
    await tx
      .insert(githubInstallations)
      .values({ id: 0, accountId: 0, login: 'local', status: 'active' })
      .onConflictDoNothing();
    const [repo] = await tx
      .insert(repositories)
      .values({
        projectId: proj!.id,
        installationId: 0,
        githubId: 0,
        fullName: project.name,
        defaultBranch: project.branch,
        isPrivate: true,
      })
      .onConflictDoUpdate({
        target: [repositories.projectId, repositories.githubId],
        set: { fullName: project.name, defaultBranch: project.branch },
      })
      .returning();
    await tx
      .insert(repositoryConfiguration)
      .values({ repositoryId: repo!.id, monitoringEnabled: true })
      .onConflictDoUpdate({
        target: repositoryConfiguration.repositoryId,
        set: { monitoringEnabled: true },
      });
    return { userId: user!.id, projectId: proj!.id, repositoryId: repo!.id };
  });
}

interface WebPanel {
  handle(req: IncomingMessage, res: ServerResponse): void;
  close(): Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createNetServer()
      .once('error', reject)
      .listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
  });

/**
 * The published package ships the panel as a self-contained Next.js server (web/apps/web/
 * server.js). It runs as a child process on a private port; the CLI forwards page requests to it.
 */
async function packagedPanel(serverJs: string, logger: Logger): Promise<WebPanel> {
  const port = await freePort();
  const child = spawn(process.execPath, [serverJs], {
    cwd: dirname(serverJs),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      // The panel's runtime (next, react, …) ships in web/vendor (see scripts/pack.mjs).
      NODE_PATH: join(serverJs, '../../../vendor'),
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (chunk: Buffer) =>
    logger.warn({ panel: chunk.toString().trim() }, 'panel'),
  );
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  for (let i = 0; ; i++) {
    const up = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' }).then(
      () => true,
      () => false,
    );
    if (up) break;
    if (child.exitCode !== null || i > 150) throw new Error('the panel server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    handle(req, res) {
      const upstream = httpRequest(
        { host: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    },
    async close() {
      if (child.exitCode === null) child.kill('SIGTERM');
      await exited;
    },
  };
}

/** In this repository: Next.js in the same process (a production build if there is one). */
async function workspacePanel(port: number): Promise<WebPanel> {
  const webDir = fileURLToPath(new URL('../../web', import.meta.url));
  const requireFromWeb = createRequire(join(webDir, 'package.json'));
  const dev = !existsSync(join(webDir, '.next', 'BUILD_ID'));
  const next = requireFromWeb('next') as (o: object) => {
    prepare(): Promise<void>;
    getRequestHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    close?(): Promise<void>;
  };
  const app = next({ dev, dir: webDir, hostname: '127.0.0.1', port, quiet: true });
  await app.prepare();
  const handle = app.getRequestHandler();
  return {
    handle: (req, res) => void handle(req, res),
    close: async () => app.close?.(),
  };
}

function webPanel(port: number, logger: Logger) {
  const packaged = fileURLToPath(new URL('../web/apps/web/server.js', import.meta.url));
  return existsSync(packaged) ? packagedPanel(packaged, logger) : workspacePanel(port);
}

export async function startEngine(o: EngineOptions): Promise<Engine> {
  const { project, settings } = o;
  const logger = createLogger({
    service: 'codeborito',
    level: o.logLevel ?? 'warn',
    pretty: true,
  });
  const database = await createLocalDatabase(join(project.dataDir, 'db'));
  const { db } = database;
  await seedCatalog(db);
  const learner = await ensureLearner(db, project);
  const ai = aiFromSettings(settings);
  const video = videoAddon(settings);

  const remote = {
    db,
    storageDir: project.dataDir,
    githubApp: null,
    remoteUrl: () => project.root,
  };
  const media = filesystemStorage(join(project.dataDir, 'media'));
  const events = createMemoryJobEvents();
  const runner = await startLocalRunner({
    db,
    events,
    logger,
    handlers: createJobHandlers({
      ...remote,
      llm: ai.llm,
      embedder: ai.embedder,
      llmDailyBudgetUsd: ai.dailyBudgetUsd,
      lectureRefreshMax: ai.llm ? 5 : 0,
      media: { storage: media, tts: video.tts },
    }),
  });

  // New commits on the followed branch are synced within seconds (git ls-remote on the project).
  const watchMs = o.watchMs ?? 3_000;
  let watching = true;
  let watch: Promise<unknown> = Promise.resolve();
  const look = () => {
    watch = pollRepositories(
      { ...remote, logger },
      { intervalMs: Math.max(1_000, watchMs - 500), only: [learner.repositoryId] },
    )
      .catch((err: unknown) => logger.warn({ err }, 'could not check for new commits'))
      .finally(() => {
        if (watching) timer = setTimeout(look, watchMs);
      });
  };
  let timer = setTimeout(look, 0);

  const codes = localLoginCodes(learner);
  const webOrigin = `http://127.0.0.1:${o.port}`;
  const api = await buildApp({
    learning: {
      db,
      events,
      webOrigin,
      localLogin: {
        login: codes,
        info: () => ({
          mode: 'local',
          project: {
            name: project.name,
            branch: project.branch,
            repositoryId: learner.repositoryId,
          },
          ai: {
            configured: Boolean(ai.config),
            label: ai.config?.label ?? null,
            local: ai.config?.local ?? false,
            embeddings: Boolean(ai.embedder),
          },
        }),
      },
      ...(ai.chat
        ? {
            tutor: {
              chat: ai.chat,
              embedder: ai.embedder,
              dailyBudgetUsd: ai.dailyBudgetUsd,
              projectDailyBudgetUsd: ai.dailyBudgetUsd,
            },
          }
        : {}),
      media: { storage: media, videoEnabled: Boolean(video.tts) },
    },
    logger,
    version: '0.0.0',
    healthChecks: { database: async () => void (await database.client.query('select 1')) },
  });
  await api.ready();

  const web = o.web === false ? null : await webPanel(o.port, logger);
  const server = createServer((req, res) => {
    if (!web || req.url?.startsWith('/api/')) return api.routing(req, res);
    web.handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', () => resolve());
  });

  return {
    url: webOrigin,
    signInUrl: () => `${webOrigin}/api/v1/auth/local?code=${codes.issue()}`,
    ai,
    videoMissing: video.tts ? [] : video.missing,
    repositoryId: learner.repositoryId,
    db,
    logger,
    idle: () => runner.idle(),
    async close() {
      watching = false;
      clearTimeout(timer);
      await watch;
      await new Promise((r) => server.close(r));
      server.closeAllConnections();
      await runner.stop();
      await api.close();
      await web?.close();
      await events.close();
      await database.close();
    },
  };
}

/** Queues a fresh sync now (used by `codeborito sync`). */
export async function requestSync(db: Database, projectId: string, repositoryId: string) {
  return enqueueJob(db, {
    kind: 'repo.sync',
    projectId,
    repositoryId,
    dedupeKey: syncDedupeKey(repositoryId),
    payload: { reason: 'manual' },
  });
}

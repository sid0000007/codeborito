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
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiFromSettings, type LocalAi } from './ai';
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

/** Next.js serves the panel from the same process; requests to /api go to the API. */
async function webHandler(port: number) {
  const webDir = fileURLToPath(new URL('../../web', import.meta.url));
  const requireFromWeb = createRequire(join(webDir, 'package.json'));
  const { existsSync } = await import('node:fs');
  const dev = !existsSync(join(webDir, '.next', 'BUILD_ID'));
  const next = requireFromWeb('next') as (o: object) => {
    prepare(): Promise<void>;
    getRequestHandler(): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    close?(): Promise<void>;
  };
  const app = next({ dev, dir: webDir, hostname: '127.0.0.1', port, quiet: true });
  await app.prepare();
  return { handle: app.getRequestHandler(), close: () => app.close?.() };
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
      media: { storage: media, tts: null },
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
          project: { name: project.name, branch: project.branch },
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
      media: { storage: media, videoEnabled: false },
    },
    logger,
    version: '0.0.0',
    healthChecks: { database: async () => void (await database.client.query('select 1')) },
  });
  await api.ready();

  const web = o.web === false ? null : await webHandler(o.port);
  const server = createServer((req, res) => {
    if (!web || req.url?.startsWith('/api/')) return api.routing(req, res);
    void web.handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', () => resolve());
  });

  return {
    url: webOrigin,
    signInUrl: () => `${webOrigin}/api/v1/auth/local?code=${codes.issue()}`,
    ai,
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

import { mediaStorageFrom } from '@app/video/storage';
import { openRouterChat, openRouterEmbeddings } from '@app/ai-engine';
import { EnvValidationError } from '@app/shared';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { buildApp } from './app';
import { type ApiConfig, loadApiConfig } from './config/env';
import { createContainer } from './container';
import { rateLimitPolicies } from './plugins/rate-limit';
import { gateway, settingsSchema } from '@app/github';
import { parseEnv } from '@app/shared';

loadWorkspaceEnv();

let config: ApiConfig;
try {
  config = loadApiConfig();
} catch (error) {
  if (error instanceof EnvValidationError) {
    process.stderr.write(`${error.message}\nSee .env.example at the repository root.\n`);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger({ service: 'api', level: config.logLevel, pretty: config.logPretty });
const container = createContainer(config, logger);
const configured = Object.keys(settingsSchema.shape).some(
  (k) => k.startsWith('GITHUB_') && process.env[k],
);
const settings = configured ? parseEnv(settingsSchema) : undefined;
if (config.env === 'production' && settings && !settings.WEB_ORIGIN.startsWith('https://')) {
  process.stderr.write(
    'Invalid environment:\n  WEB_ORIGIN: must be an https:// URL in production\n',
  );
  process.exit(1);
}
const app = await buildApp({
  github: settings ? { settings, remote: gateway(settings), db: container.database.db } : undefined,
  learning: {
    db: container.database.db,
    events: container.jobEvents,
    webOrigin: settings?.WEB_ORIGIN ?? config.webOrigin,
    devLogin: config.devLogin,
    tutor: config.llm
      ? {
          chat: openRouterChat({ apiKey: config.llm.apiKey, model: config.llm.model }),
          embedder: openRouterEmbeddings({
            apiKey: config.llm.apiKey,
            model: config.llm.embeddingModel,
          }),
          dailyBudgetUsd: config.llm.dailyBudgetUsd,
          projectDailyBudgetUsd: config.llm.projectDailyBudgetUsd,
        }
      : undefined,
    media: {
      storage: mediaStorageFrom(config.media.storage),
      videoEnabled: Boolean(config.media.tts),
    },
  },
  logger,
  version: config.version,
  healthChecks: container.healthChecks,
  bodyLimit: config.bodyLimit,
  trustProxy: config.trustProxy,
  hsts: config.env === 'production',
  ...(config.rateLimit && {
    rateLimit: {
      store: container.rateLimitStore,
      policies: rateLimitPolicies(config.rateLimit),
    },
  }),
});

let shuttingDown = false;
async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  try {
    await app.close();
    await container.close();
  } finally {
    process.exit(exitCode);
  }
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

try {
  await app.listen({ host: config.server.host, port: config.server.port });
} catch (error) {
  logger.fatal({ err: error }, 'failed to start api');
  await container.close();
  process.exit(1);
}

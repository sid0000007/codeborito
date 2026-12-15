import { EnvValidationError } from '@app/shared';
import { createLogger, loadWorkspaceEnv } from '@app/shared/node';
import { buildApp } from './app';
import { type ApiConfig, loadApiConfig } from './config/env';
import { createContainer } from './container';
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
const app = await buildApp({
  github: settings ? { settings, remote: gateway(settings), db: container.database.db } : undefined,
  logger,
  version: config.version,
  healthChecks: container.healthChecks,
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

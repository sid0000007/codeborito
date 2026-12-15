import { pino, type Logger } from 'pino';
import pretty from 'pino-pretty';
import type { LogLevel } from '../env/parse-env';

export type { Logger } from 'pino';

export interface CreateLoggerOptions {
  /** Service name attached to every log line (e.g. "api", "worker"). */
  service: string;
  level: LogLevel;
  /** Human-readable output for local terminals; JSON otherwise. */
  pretty: boolean;
}

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
];

export function createLogger({ service, level, pretty: usePretty }: CreateLoggerOptions): Logger {
  const options = {
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  };

  if (!usePretty) return pino(options);

  // In-process stream (not a worker transport) so it works unchanged inside bundled output.
  return pino(
    options,
    pretty({ colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' }),
  );
}

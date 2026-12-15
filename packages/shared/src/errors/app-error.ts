import { type ErrorCode, errorCodeHttpStatus } from './error-codes';

export interface AppErrorOptions {
  details?: unknown;
  cause?: unknown;
  /** Overrides the default HTTP status for the error code. */
  statusCode?: number;
}

/**
 * The single error type that crosses module boundaries.
 * The API error handler converts it into the standard error envelope.
 */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.statusCode = options.statusCode ?? errorCodeHttpStatus[code];
    this.details = options.details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

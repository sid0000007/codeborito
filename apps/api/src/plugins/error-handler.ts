import { type ApiErrorBody, ErrorCode, errorCodeFromHttpStatus, isAppError } from '@app/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';
import type { AppInstance } from '../types';

function sendError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  error: Omit<ApiErrorBody['error'], 'requestId'>,
) {
  const body: ApiErrorBody = { error: { ...error, requestId: request.id } };
  return reply.status(statusCode).send(body);
}

/**
 * Converts every error into the standard envelope. Must be registered before routes.
 * - Request validation  -> 400 VALIDATION_ERROR (with field details)
 * - AppError            -> its own code/status
 * - Framework 4xx       -> mapped code, original message
 * - Anything else       -> 500 INTERNAL_ERROR, message hidden, full error logged
 */
export function registerErrorHandling(app: AppInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      return sendError(reply, request, 400, {
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Request validation failed',
        details: error.validation.map((issue) => ({
          path: issue.instancePath,
          message: issue.message,
        })),
      });
    }

    if (isAppError(error)) {
      const level = error.statusCode >= 500 ? 'error' : 'info';
      request.log[level]({ err: error, code: error.code }, error.message);
      return sendError(reply, request, error.statusCode, {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      });
    }

    if (!isResponseSerializationError(error)) {
      const statusCode = (error as { statusCode?: unknown }).statusCode;
      if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
        return sendError(reply, request, statusCode, {
          code: errorCodeFromHttpStatus(statusCode),
          message: error instanceof Error ? error.message : 'Bad request',
        });
      }
    }

    request.log.error({ err: error }, 'unhandled error');
    return sendError(reply, request, 500, {
      code: ErrorCode.INTERNAL_ERROR,
      message: 'An unexpected error occurred',
    });
  });

  app.setNotFoundHandler((request, reply) =>
    sendError(reply, request, 404, {
      code: ErrorCode.NOT_FOUND,
      message: `Route ${request.method} ${request.url} not found`,
    }),
  );
}

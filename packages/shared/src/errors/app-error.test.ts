import { describe, expect, it } from 'vitest';
import { AppError, isAppError } from './app-error';
import { ErrorCode, errorCodeFromHttpStatus } from './error-codes';

describe('AppError', () => {
  it('derives the HTTP status from the error code', () => {
    const error = new AppError(ErrorCode.NOT_FOUND, 'Repository not found', { details: { id: 1 } });

    expect(error.statusCode).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.details).toEqual({ id: 1 });
    expect(isAppError(error)).toBe(true);
    expect(isAppError(new Error('plain'))).toBe(false);
  });

  it('allows the status to be overridden and preserves the cause', () => {
    const cause = new Error('socket closed');
    const error = new AppError(ErrorCode.SERVICE_UNAVAILABLE, 'Redis down', {
      statusCode: 502,
      cause,
    });

    expect(error.statusCode).toBe(502);
    expect(error.cause).toBe(cause);
  });
});

describe('errorCodeFromHttpStatus', () => {
  it.each([
    [404, 'NOT_FOUND'],
    [413, 'PAYLOAD_TOO_LARGE'],
    [418, 'BAD_REQUEST'],
    [502, 'INTERNAL_ERROR'],
    [503, 'SERVICE_UNAVAILABLE'],
  ])('maps %i to %s', (status, code) => {
    expect(errorCodeFromHttpStatus(status)).toBe(code);
  });
});

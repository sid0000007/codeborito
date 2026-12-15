import { createLogger } from '@app/shared/node';
import { describe, expect, it, vi } from 'vitest';
import { waitForDependencies } from './startup';

const logger = createLogger({ service: 'worker-test', level: 'silent', pretty: false });
const noSleep = async () => {};

describe('waitForDependencies', () => {
  it('resolves once every dependency is reachable, re-checking only failed ones', async () => {
    const database = vi.fn().mockResolvedValue(undefined);
    const redis = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(undefined);

    await waitForDependencies({ database, redis }, logger, {
      attempts: 3,
      delayMs: 0,
      timeoutMs: 50,
      sleep: noSleep,
    });

    expect(database).toHaveBeenCalledTimes(1);
    expect(redis).toHaveBeenCalledTimes(2);
  });

  it('names the dependencies that never became available', async () => {
    const sleep = vi.fn(noSleep);

    await expect(
      waitForDependencies(
        { database: async () => {}, redis: () => new Promise<void>(() => {}) },
        logger,
        { attempts: 2, delayMs: 10, timeoutMs: 20, sleep },
      ),
    ).rejects.toThrow('dependencies unavailable after 2 attempts: redis');
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

import { EventEmitter } from 'node:events';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { pingRedis } from './redis';

function fakeRedis(status: string) {
  const client = Object.assign(new EventEmitter(), {
    status,
    ping: vi.fn().mockResolvedValue('PONG'),
  });
  return client as typeof client & Redis;
}

describe('pingRedis', () => {
  it('waits for a connecting client to become ready before pinging', async () => {
    const client = fakeRedis('connecting');
    const result = pingRedis(client, 1_000);

    expect(client.ping).not.toHaveBeenCalled();
    client.status = 'ready';
    client.emit('ready');

    await expect(result).resolves.toBeUndefined();
    expect(client.ping).toHaveBeenCalledOnce();
  });

  it('fails with the connection status when the client never becomes ready', async () => {
    const client = fakeRedis('reconnecting');

    await expect(pingRedis(client, 20)).rejects.toThrow('redis not ready (status: reconnecting)');
    expect(client.listenerCount('ready')).toBe(0);
    expect(client.ping).not.toHaveBeenCalled();
  });
});

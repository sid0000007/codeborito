import { describe, expect, it } from 'vitest';
import { requireUser } from '../src/auth';

describe('requireUser', () => {
  it('rejects a missing header', () => {
    expect(() => requireUser(undefined)).toThrow('missing token');
  });
});

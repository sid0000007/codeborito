import { describe, expect, it } from 'vitest';
import { localInfoSchema } from './local';

describe('localInfoSchema', () => {
  const info = {
    mode: 'local',
    project: { name: 'shop', branch: 'main', repositoryId: 'r1' },
    ai: { configured: true, label: 'Ollama · qwen2.5-coder:7b', local: true, embeddings: true },
  };

  it('accepts what the CLI serves, including an unconfigured AI', () => {
    expect(localInfoSchema.parse(info)).toEqual(info);
    const off = {
      ...info,
      ai: { configured: false, label: null, local: false, embeddings: false },
    };
    expect(localInfoSchema.parse(off)).toEqual(off);
  });

  it('rejects other modes and missing fields', () => {
    expect(localInfoSchema.safeParse({ ...info, mode: 'hosted' }).success).toBe(false);
    expect(localInfoSchema.safeParse({ ...info, ai: { configured: true } }).success).toBe(false);
  });
});
